// M01-06: lists and dynamic segments — the rule compiler, the consent default, refresh on change
// events, static lists, brand scope, company isolation and permissions, over the whole API.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { checkRules, compileRules, type CompileContext, MAX_CONDITIONS, Params, type RuleDocument, type RulesContext } from './segment-rules.js';
import { type JoinEvent, SegmentsService } from './segments.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const indianMobile = () => `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const doc = (...rules: unknown[]): RuleDocument => ({ version: 1, root: { op: 'and', rules } }) as RuleDocument;
const LIST_ID = '11111111-1111-4111-8111-111111111111';

const rulesContext: RulesContext = {
  customFields: new Map([
    ['size', 'select'],
    ['score', 'number'],
    ['birthday', 'date'],
    ['notes', 'text'],
  ]),
  references: new Map([[LIST_ID, { kind: 'list', active: true }]]),
};
const compileContext: CompileContext = { ...rulesContext, timeZone: 'Asia/Dubai', currency: 'AED' };

describe('Rule documents and the compiler (M01-06)', () => {
  const every: unknown[] = [
    { type: 'field', field: 'name', operator: 'contains', value: 'rao' },
    { type: 'field', field: 'email_domain', operator: 'equals', value: 'gmail.com' },
    { type: 'field', field: 'city', operator: 'in', value: ['Dubai', 'Sharjah'] },
    { type: 'field', field: 'company', operator: 'is_empty' },
    { type: 'field', field: 'source', operator: 'not_equals', value: 'import' },
    { type: 'field', field: 'country', operator: 'in', value: ['AE'] },
    { type: 'field', field: 'phone_country', operator: 'in', value: ['AE', 'IN'] },
    { type: 'field', field: 'language', operator: 'not_in', value: ['hi'] },
    { type: 'field', field: 'owner', operator: 'is_not_empty' },
    { type: 'field', field: 'brand', operator: 'in', value: [LIST_ID] },
    { type: 'field', field: 'tags', operator: 'has_all', value: ['vip', 'gold'] },
    { type: 'field', field: 'created_at', operator: 'within_last_days', value: 30 },
    { type: 'field', field: 'updated_at', operator: 'between', value: { from: '2026-01-01', to: '2026-06-30' } },
    { type: 'custom', key: 'size', operator: 'in', value: ['M'] },
    { type: 'custom', key: 'score', operator: 'gte', value: 10 },
    { type: 'custom', key: 'birthday', operator: 'before', value: '2000-01-01' },
    { type: 'custom', key: 'notes', operator: 'contains', value: 'x' },
    { type: 'event', event: 'purchase', did: true, atLeast: 2, amountAtLeast: '500.00' },
    { type: 'event', event: 'message_opened', channel: 'email', did: false, lastDays: 90 },
    { type: 'event', event: 'page_visit', did: true, from: '2026-01-01', to: '2026-02-01' },
    { type: 'consent', purpose: 'whatsapp', status: 'given' },
    { type: 'consent', purpose: 'sms', status: 'none' },
    { type: 'member', of: LIST_ID, member: true },
  ];

  it('accepts every condition type and compiles it with values only as parameters', () => {
    const rules = { version: 1, root: { op: 'or', rules: [{ op: 'and', rules: every.slice(0, 12) }, { op: 'and', rules: every.slice(12) }] } };
    expect(checkRules(rules, rulesContext)).toEqual([]);
    const params = new Params();
    const sql = compileRules(rules as RuleDocument, compileContext, params);
    expect(sql).toContain(' OR ');
    for (const value of ['rao', 'gmail.com', 'Dubai', 'vip', 'purchase', '500.00', 'Asia/Dubai']) expect(sql).not.toContain(value);
    expect(params.values).toEqual(expect.arrayContaining(['rao', 'gmail.com', 'Asia/Dubai', '500.00', ['+971%', '+91%'], ['vip', 'gold'], 'AED']));
  });

  it('refuses wrong operators, values, unknown fields and lists, too deep and too many', () => {
    const problem = (rules: unknown) => checkRules(rules, rulesContext);
    expect(problem(doc({ type: 'field', field: 'tags', operator: 'equals', value: 'x' }))[0]!.code).toBe('invalid_choice');
    expect(problem(doc({ type: 'field', field: 'created_at', operator: 'before', value: '2026-02-30' }))[0]!.code).toBe('field_invalid');
    expect(problem(doc({ type: 'field', field: 'country', operator: 'in', value: ['XX'] }))[0]!.code).toBe('field_invalid');
    expect(problem(doc({ type: 'field', field: 'shoe', operator: 'equals', value: 'x' }))[0]!.code).toBe('field_invalid');
    expect(problem(doc({ type: 'custom', key: 'nope', operator: 'equals', value: 'x' }))[0]!.code).toBe('invalid_choice');
    expect(problem(doc({ type: 'custom', key: 'score', operator: 'contains', value: 'x' }))[0]!.code).toBe('invalid_choice');
    expect(problem(doc({ type: 'member', of: '22222222-2222-4222-8222-222222222222', member: true }))[0]!.code).toBe('invalid_choice');
    expect(problem(doc({ type: 'event', event: 'purchase', did: true, lastDays: 5, from: '2026-01-01' }))[0]!.code).toBe('field_invalid');
    expect(problem({ version: 2, root: { op: 'and', rules: [] } })[0]!.code).toBe('field_invalid');
    const leaf = { type: 'consent', purpose: 'email', status: 'given' };
    expect(problem(doc({ op: 'and', rules: [{ op: 'or', rules: [leaf] }] }))).toEqual([]);
    expect(problem(doc({ op: 'and', rules: [{ op: 'or', rules: [{ op: 'and', rules: [leaf] }] }] }))[0]!.code).toBe('segment_too_deep');
    const many = Array.from({ length: 30 }, () => leaf);
    expect(problem(doc({ op: 'or', rules: many }, { op: 'or', rules: many })).map((item) => item.code)).toContain('segment_too_many_conditions');
    expect(MAX_CONDITIONS).toBe(50);
  });
});

describe('Lists and segments over the API (M01-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;
  let segments: SegmentsService;
  let brands: { id: string; name: string }[];
  const city = `Segtown${unique()}`;
  const joins: JoinEvent[] = [];
  const people: Record<string, { id: string }> = {};

  const contact = (body: Record<string, unknown>) =>
    owner.post('/v1/contacts').send({ firstName: 'Seg', lastName: unique(), email: `s.${unique()}@example.in`, phone: indianMobile(), city, ...body }).expect(201);
  const consent = (id: string, purpose: string, status = 'given') => owner.post(`/v1/contacts/${id}/consent`).send({ purpose, status }).expect(201);
  const inCity = (...rules: unknown[]) => doc({ type: 'field', field: 'city', operator: 'equals', value: city }, ...rules);
  const timeline = (id: string) =>
    asAdmin(async (admin) => (await admin.query(`SELECT type, summary FROM contacts.events WHERE contact_id = $1 AND type LIKE 'segment_%' AND (summary->>'segmentId')::uuid NOT IN (SELECT id FROM segments.segments WHERE sample) ORDER BY seq`, [id])).rows);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    segments = app.get(SegmentsService);
    segments.onJoin((event) => void joins.push(event));
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    brands = (await owner.get('/v1/brands').expect(200)).body.items;
    const home = brands.find((brand) => brand.name === 'Lotus Home')!;
    const kids = brands.find((brand) => brand.name !== 'Lotus Home')!;
    // Four people in a town of their own: two buyers (one with email consent), one Hindi speaker, one Kids-only.
    people.asha = (await contact({ firstName: 'Asha', brandIds: [home.id], tags: ['vip'] })).body;
    people.ravi = (await contact({ firstName: 'Ravi', brandIds: [home.id] })).body;
    people.meena = (await contact({ firstName: 'Meena', language: 'hi', brandIds: [home.id] })).body;
    people.kid = (await contact({ firstName: 'Kiran', brandIds: [kids.id] })).body;
    await consent(people.asha!.id, 'email');
    await consent(people.kid!.id, 'email');
    await consent(people.meena!.id, 'whatsapp');
    for (const id of [people.asha!.id, people.ravi!.id]) {
      for (const amount of ['300.00', '400.00']) {
        await owner.post(`/v1/contacts/${id}/events`).send({ type: 'purchase', occurredAt: '2026-05-01T10:00:00Z', amount: { amount, currency: 'INR' } }).expect(201);
      }
    }
    await segments.processQueue();
  });

  afterAll(async () => {
    await segments.processQueue();
    await app.get(ContactsService).idle();
    await app.close();
  });

  it('previews counts, leaves out people without consent by default, and shows a sample', async () => {
    const buyers = inCity({ type: 'event', event: 'purchase', did: true, atLeast: 2, amountAtLeast: '700' });
    const preview = (await owner.post('/v1/segments/preview').send({ rules: buyers, marketableFor: ['email'] }).expect(200)).body;
    expect(preview).toMatchObject({ matched: 2, count: 1, excluded: 1, marketableFor: ['email'] });
    expect(preview.sample).toEqual([expect.objectContaining({ id: people.asha!.id, email: expect.stringContaining('@example.in') })]);
    expect(preview.tookMs).toBeLessThan(2000);
    // Purchased twice but not in the last 90 days (all purchases were in May).
    const lapsed = inCity({ type: 'event', event: 'purchase', did: true, atLeast: 2 }, { type: 'event', event: 'purchase', did: false, lastDays: 90 });
    expect((await owner.post('/v1/segments/preview').send({ rules: lapsed }).expect(200)).body).toMatchObject({ matched: 2, count: 1 });
    // OR groups, tags and language; consent for WhatsApp.
    const either = { version: 1, root: { op: 'or', rules: [{ op: 'and', rules: inCity().root.rules.concat([{ type: 'field', field: 'tags', operator: 'has_any', value: ['vip'] }]) }, { op: 'and', rules: inCity({ type: 'field', field: 'language', operator: 'in', value: ['hi'] }).root.rules }] } };
    expect((await owner.post('/v1/segments/preview').send({ rules: either, marketableFor: ['whatsapp'] }).expect(200)).body).toMatchObject({ matched: 2, count: 1, excluded: 1 });
    // A viewer sees counts and a masked sample.
    const masked = (await viewer.post('/v1/segments/preview').send({ rules: buyers }).expect(200)).body;
    expect(masked.sample[0]).toMatchObject({ id: null, displayName: expect.stringContaining('•••'), email: expect.stringContaining('***') });
  });

  it('keeps SQL injection attempts as plain values', async () => {
    const attack = "x'); DROP TABLE contacts.contacts; --";
    const rules = doc({ type: 'field', field: 'city', operator: 'equals', value: attack }, { type: 'field', field: 'tags', operator: 'has_any', value: [attack] }, { type: 'custom', key: 'nope', operator: 'equals', value: attack });
    const refused = (await owner.post('/v1/segments/preview').send({ rules }).expect(400)).body;
    expect(refused.error.fields[0]).toMatchObject({ code: 'invalid_choice' });
    const ok = (await owner.post('/v1/segments/preview').send({ rules: doc(rules.root.rules[0], rules.root.rules[1]) }).expect(200)).body;
    expect(ok.matched).toBe(0);
    expect((await asAdmin((admin) => admin.query('SELECT count(*)::int AS n FROM contacts.contacts'))).rows[0].n).toBeGreaterThan(0);
  });

  it('switching the consent filter off: Owner only, recorded in the audit log', async () => {
    const body = { name: `Service ${unique()}`, rules: inCity(), marketableFor: ['email'], includeNonConsented: true };
    const refused = await manager.post('/v1/segments').send(body).expect(403);
    expect(refused.body.error.code).toBe('segment_consent_filter_locked');
    await marketer.post('/v1/segments/preview').send({ rules: inCity(), includeNonConsented: true }).expect(403);
    const created = (await owner.post('/v1/segments').send(body).expect(201)).body;
    expect(created).toMatchObject({ includeNonConsented: true, memberCount: 4, excludedCount: 0 });
    const audit = (await asAdmin((admin) => admin.query(`SELECT action, after FROM audit.entries WHERE record_id = $1`, [created.id]))).rows;
    expect(audit[0]).toMatchObject({ action: 'create', after: expect.objectContaining({ includeNonConsented: true }) });
  });

  it('refreshes membership on contact, consent and event changes, with timeline join/leave', async () => {
    const segment = (await marketer.post('/v1/segments').send({ name: `Buyers ${unique()}`, rules: inCity({ type: 'event', event: 'purchase', did: true }), marketableFor: ['email'] }).expect(201)).body;
    expect(segment).toMatchObject({ memberCount: 1, excludedCount: 1 });
    expect(await segments.members(LOTUS_ID, segment.id)).toEqual([people.asha!.id]);
    // The first build writes no "joined" events.
    expect(await timeline(people.asha!.id)).toEqual([]);
    // Consent given → joins.
    await consent(people.ravi!.id, 'email');
    await segments.processQueue();
    expect((await segments.members(LOTUS_ID, segment.id)).sort()).toEqual([people.asha!.id, people.ravi!.id].sort());
    expect(await timeline(people.ravi!.id)).toEqual([{ type: 'segment_joined', summary: { segmentId: segment.id, segment: segment.name } }]);
    expect(joins.some((event) => event.segmentId === segment.id && event.contactIds.includes(people.ravi!.id))).toBe(true);
    // Consent withdrawn → leaves.
    await consent(people.ravi!.id, 'email', 'withdrawn');
    await segments.processQueue();
    expect(await segments.members(LOTUS_ID, segment.id)).toEqual([people.asha!.id]);
    expect((await timeline(people.ravi!.id)).map((event) => event.type)).toEqual(['segment_joined', 'segment_left']);
    // An event recorded → joins (Meena buys; she gives email consent first).
    await consent(people.meena!.id, 'email');
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, segment.id)).toBe(1);
    await owner.post(`/v1/contacts/${people.meena!.id}/events`).send({ type: 'purchase', amount: { amount: '10.00', currency: 'INR' } }).expect(201);
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, segment.id)).toBe(2);
    // A contact change → leaves (moves town), and archived contacts leave too.
    const moved = (await owner.get(`/v1/contacts/${people.meena!.id}`).expect(200)).body;
    await owner.patch(`/v1/contacts/${moved.id}`).send({ city: 'Elsewhere' }).expect(200);
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, segment.id)).toBe(1);
    await owner.patch(`/v1/contacts/${moved.id}`).send({ city }).expect(200);
    await owner.post(`/v1/contacts/${moved.id}/status`).send({ status: 'archived' }).expect(200);
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, segment.id)).toBe(1);
    await owner.post(`/v1/contacts/${moved.id}/status`).send({ status: 'active' }).expect(200);
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, segment.id)).toBe(2);
    // "View members": the contacts list filtered by segment; the profile shows it.
    const list = (await owner.get(`/v1/contacts?segment=${segment.id}`).expect(200)).body;
    expect(list.total).toBe(2);
    const of = (await owner.get(`/v1/segments/of-contact/${people.asha!.id}`).expect(200)).body.items;
    expect(of).toEqual(expect.arrayContaining([expect.objectContaining({ id: segment.id, kind: 'segment' })]));
    // A rule edit recomputes; members() can add a purpose.
    await marketer.patch(`/v1/segments/${segment.id}`).send({ rules: inCity({ type: 'field', field: 'tags', operator: 'has_any', value: ['vip'] }) }).expect(200);
    expect(await segments.members(LOTUS_ID, segment.id)).toEqual([people.asha!.id]);
    expect(await segments.count(LOTUS_ID, segment.id, { marketableFor: ['whatsapp'] })).toBe(0);
    expect(await segments.recomputeEverything()).toBeGreaterThan(0);
  });

  it('static lists: add, remove, use in a segment rule; cycles refused', async () => {
    const list = (await marketer.post('/v1/lists').send({ name: `Showroom ${unique()}` }).expect(201)).body;
    const added = (await marketer.post(`/v1/lists/${list.id}/members`).send({ contactIds: [people.asha!.id, people.ravi!.id, people.ravi!.id] }).expect(200)).body;
    expect(added).toEqual({ added: 2, skipped: 0 });
    expect((await marketer.get(`/v1/lists/${list.id}`).expect(200)).body.memberCount).toBe(2);
    await marketer.post(`/v1/lists/${list.id}/members`).send({ contactIds: Array.from({ length: 1001 }, () => people.asha!.id) }).expect(400);
    const inList = (await marketer.post('/v1/segments').send({ name: `In list ${unique()}`, rules: doc({ type: 'member', of: list.id, member: true }), marketableFor: ['email'] }).expect(201)).body;
    expect(inList.memberCount).toBe(1);
    await marketer.post(`/v1/lists/${list.id}/members/remove`).send({ contactIds: [people.asha!.id] }).expect(200);
    await segments.processQueue();
    expect(await segments.count(LOTUS_ID, inList.id)).toBe(0);
    expect((await timeline(people.asha!.id)).map((event) => event.type)).toContain('segment_left');
    // Lists apply their consent purposes when used as an audience.
    expect(await segments.count(LOTUS_ID, list.id)).toBe(0);
    expect(await segments.count(LOTUS_ID, list.id, { marketableFor: [] })).toBe(1);
    // A → B → A is refused; so is referencing itself; a list in use cannot be archived.
    const outer = (await marketer.post('/v1/segments').send({ name: `Outer ${unique()}`, rules: doc({ type: 'member', of: inList.id, member: true }) }).expect(201)).body;
    const cycle = await marketer.patch(`/v1/segments/${inList.id}`).send({ rules: doc({ type: 'member', of: outer.id, member: true }) }).expect(400);
    expect(cycle.body.error.code).toBe('segment_cycle');
    await marketer.patch(`/v1/segments/${inList.id}`).send({ rules: doc({ type: 'member', of: inList.id, member: true }) }).expect(400);
    expect((await marketer.post(`/v1/lists/${list.id}/status`).send({ status: 'archived' }).expect(409)).body.error.code).toBe('segment_in_use');
    // Duplicate and rename; names are unique per kind.
    const copy = (await marketer.post(`/v1/segments/${outer.id}/duplicate`).send({ name: `${outer.name} copy` }).expect(201)).body;
    expect(copy.rules).toEqual(outer.rules);
    expect((await marketer.patch(`/v1/segments/${copy.id}`).send({ name: outer.name }).expect(409)).body.error.code).toBe('segment_name_taken');
    await marketer.post(`/v1/segments/${copy.id}/status`).send({ status: 'archived' }).expect(200);
    expect((await marketer.get('/v1/segments?status=archived').expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(copy.id);
  });

  it('agency: only their brands’ segments and contacts', async () => {
    const home = brands.find((brand) => brand.name === 'Lotus Home')!;
    const kids = brands.find((brand) => brand.name !== 'Lotus Home')!;
    const companyWide = (await owner.post('/v1/segments').send({ name: `All ${unique()}`, rules: inCity() }).expect(201)).body;
    await agency.post('/v1/segments').send({ name: `No brand ${unique()}`, rules: inCity() }).expect(400);
    await agency.post('/v1/segments').send({ name: `Kids ${unique()}`, brandId: kids.id, rules: inCity() }).expect(400);
    const own = (await agency.post('/v1/segments').send({ name: `Home ${unique()}`, brandId: home.id, rules: inCity(), marketableFor: ['email'] }).expect(201)).body;
    expect(own.memberCount).toBeGreaterThan(0);
    expect(await segments.members(LOTUS_ID, own.id)).not.toContain(people.kid!.id);
    const visible = (await agency.get('/v1/segments').expect(200)).body.items.map((item: { id: string }) => item.id);
    expect(visible).toContain(own.id);
    expect(visible).not.toContain(companyWide.id);
    await agency.get(`/v1/segments/${companyWide.id}`).expect(404);
    await agency.post('/v1/segments/preview').send({ rules: doc({ type: 'member', of: companyWide.id, member: true }) }).expect(400);
    const preview = (await agency.post('/v1/segments/preview').send({ rules: inCity(), marketableFor: ['email'] }).expect(200)).body;
    expect(preview.sample.map((row: { id: string }) => row.id)).not.toContain(people.kid!.id);
  });

  it('company isolation and permissions', async () => {
    const segment = (await owner.post('/v1/segments').send({ name: `Private ${unique()}`, rules: inCity() }).expect(201)).body;
    await desertOwner.get(`/v1/segments/${segment.id}`).expect(404);
    expect((await desertOwner.get('/v1/segments').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(segment.id);
    await desertOwner.post(`/v1/lists/${segment.id}/members`).send({ contactIds: [people.asha!.id] }).expect(404);
    await viewer.get(`/v1/segments/${segment.id}`).expect(200);
    await viewer.post('/v1/segments').send({ name: 'Nope', rules: inCity() }).expect(403);
    await viewer.post('/v1/lists').send({ name: 'Nope' }).expect(403);
    await viewer.get(`/v1/segments/of-contact/${people.asha!.id}`).expect(403);
    const schema = (await viewer.get('/v1/segments/schema').expect(200)).body;
    expect(schema.title).toContain('version 1');
  });

  it('the compiled query can use the indexes (EXPLAIN)', async () => {
    const params = new Params();
    const where = compileRules(
      doc({ type: 'event', event: 'purchase', did: true, lastDays: 90 }, { type: 'consent', purpose: 'email', status: 'given' }),
      { timeZone: 'Asia/Kolkata', currency: 'INR', customFields: new Map(), references: new Map() },
      params,
    );
    const plan = await asAdmin(async (admin) => {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL enable_seqscan = off');
      const { rows } = await admin.query(`EXPLAIN SELECT count(*) FROM contacts.contacts c WHERE ${where}`, params.values);
      await admin.query('ROLLBACK');
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    expect(plan).toMatch(/events_segment_idx|events_contact_idx/);
    expect(plan).toMatch(/consent_records_contact_purpose_idx|consent_records_latest_idx/);
  });
});
