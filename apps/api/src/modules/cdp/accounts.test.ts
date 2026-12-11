// M21-05: B2B accounts through the API — suggestions from work email domains (never free mail),
// create (members linked by domain), the committee and missing roles, members by hand, the score
// recalculated from members' events, segment conditions, Agency scoping, audit and delete.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M21-05 B2B accounts', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let home: string;
  let kids: string;
  const tag = unique();
  const domain = `acme-${tag}.in`;
  const people: Record<string, string> = {};
  let accountId: string;

  const create = async (key: string, body: Record<string, unknown>) => {
    people[key] = (await owner.post('/v1/contacts').send({ lastName: `Acc${tag}`, ...body }).expect(201)).body.id;
  };
  const deliverAll = async () => {
    for (let round = 0; round < 200; round += 1) if (!(await app.get(EventLogService).deliver(['cdp.accounts'])).delivered) return;
  };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    const brands: { id: string; name: string }[] = (await owner.get('/v1/brands').expect(200)).body.items;
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    await create('ravi', { firstName: 'Ravi', email: `ravi@${domain}`, brandIds: [home] });
    await create('meena', { firstName: 'Meena', email: `meena@${domain}`, brandIds: [kids] });
    await create('gmail', { firstName: 'Gita', email: `gita.${tag}@gmail.com`, brandIds: [home] });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('suggests work email domains, never free mail; creates an account and links people by domain', async () => {
    const suggestions = (await owner.get('/v1/accounts/suggestions').expect(200)).body.items as { domain: string; contacts: number }[];
    expect(suggestions.find((item) => item.domain === domain)).toMatchObject({ contacts: 2 });
    expect(suggestions.some((item) => item.domain === 'gmail.com')).toBe(false);

    expect((await owner.post('/v1/accounts').send({ name: 'Gmail Inc', domain: 'gmail.com' }).expect(400)).body.error.fields[0].code).toBe('account_free_mail_domain');
    await viewer.post('/v1/accounts').send({ name: 'Acme' }).expect(403);
    await viewer.get('/v1/accounts').expect(403);
    const made = (await owner.post('/v1/accounts').send({ name: `Acme ${tag}`, domain: `https://www.${domain.toUpperCase()}/about`, industry: 'Retail', sizeBand: '51_200', country: 'IN' }).expect(201)).body;
    accountId = made.id;
    expect(made).toMatchObject({ domain, industry: 'Retail', sizeBand: '51_200', memberCount: 2, canEdit: true, missingRoles: ['decision_maker', 'champion', 'influencer', 'user'] });
    expect(made.members.map((member: { linkedVia: string; role: string }) => `${member.linkedVia}:${member.role}`)).toEqual(['domain:unknown', 'domain:unknown']);
    expect((await owner.post('/v1/accounts').send({ name: 'Acme again', domain }).expect(409)).body.error.code).toBe('account_domain_taken');
    expect((await owner.get('/v1/accounts/suggestions').expect(200)).body.items.some((item: { domain: string }) => item.domain === domain)).toBe(false);

    // A new person with the domain joins through the event log.
    await create('arun', { firstName: 'Arun', email: `arun@${domain}`, brandIds: [home] });
    await deliverAll();
    expect((await owner.get(`/v1/accounts/${accountId}`).expect(200)).body.memberCount).toBe(3);
  });

  it('the buying committee: roles, missing roles, members by hand (one account each), audited', async () => {
    await owner.patch(`/v1/accounts/${accountId}/members/${people.ravi}`).send({ role: 'decision_maker' }).expect(200);
    await owner.patch(`/v1/accounts/${accountId}/members/${people.meena}`).send({ role: 'nobody' }).expect(400);
    const detail = (await owner.patch(`/v1/accounts/${accountId}/members/${people.meena}`).send({ role: 'champion' }).expect(200)).body;
    expect(detail.missingRoles).toEqual(['influencer', 'user']);
    expect(detail.committee.find((item: { role: string }) => item.role === 'decision_maker').count).toBe(1);
    const withGita = (await owner.post(`/v1/accounts/${accountId}/members`).send({ contactId: people.gmail, role: 'user' }).expect(201)).body;
    expect(withGita.members.find((member: { contactId: string }) => member.contactId === people.gmail)).toMatchObject({ role: 'user', linkedVia: 'hand' });
    const other = (await owner.post('/v1/accounts').send({ name: `Other ${tag}` }).expect(201)).body;
    expect((await owner.post(`/v1/accounts/${other.id}/members`).send({ contactId: people.gmail }).expect(409)).body.error.code).toBe('account_member_elsewhere');
    await owner.delete(`/v1/accounts/${accountId}/members/${people.arun}`).expect(200);
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'account_member' AND record_label LIKE $2 ORDER BY occurred_at`, [LOTUS_ID, `Acme ${tag}%`]))).rows.map((row) => row.action);
    expect(audit).toEqual(['update', 'update', 'create', 'delete']);
  });

  it('the score comes from the members and is recalculated when their events arrive', async () => {
    const before = (await owner.get(`/v1/accounts/${accountId}`).expect(200)).body;
    expect(before.reasons.map((reason: { code: string }) => reason.code)).toEqual(['lead_scores', 'engagement', 'committee', 'engaged_people']);
    expect(before.reasons.find((reason: { code: string }) => reason.code === 'committee')).toMatchObject({ value: 3, points: 15 });
    await owner.post(`/v1/contacts/${people.ravi}/events`).send({ type: 'page_visit', summary: { page: '/pricing' } }).expect(201);
    await owner.post(`/v1/contacts/${people.meena}/events`).send({ type: 'page_visit', summary: { page: '/demo' } }).expect(201);
    await deliverAll();
    const after = (await owner.get(`/v1/accounts/${accountId}`).expect(200)).body;
    expect(after.score).toBeGreaterThan(before.score);
    expect(after.reasons.find((reason: { code: string }) => reason.code === 'engaged_people')).toMatchObject({ value: 2, points: 6 });
    expect(after.activity.map((item: { summary: { page?: string } }) => item.summary.page)).toEqual(expect.arrayContaining(['/pricing', '/demo']));
    const list = (await owner.get(`/v1/accounts?q=${encodeURIComponent(`acme ${tag}`)}&industry=retail&size=51_200&minScore=1`).expect(200)).body;
    expect(list.items.map((item: { id: string }) => item.id)).toEqual([accountId]);
    expect((await owner.get(`/v1/accounts?q=${encodeURIComponent(`acme ${tag}`)}&minScore=100`).expect(200)).body.items).toEqual([]);
    expect((await owner.get(`/v1/accounts/of-contact/${people.ravi}`).expect(200)).body.account).toMatchObject({ id: accountId, role: 'decision_maker' });
  });

  it('segments can use account conditions', async () => {
    const rules = (condition: Record<string, unknown>) => ({ version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'name', operator: 'contains', value: `Acc${tag}` }, condition] } });
    const preview = async (condition: Record<string, unknown>) => {
      const answer = await owner.post('/v1/segments/preview').send({ rules: rules(condition) });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body.matched;
    };
    expect(await preview({ type: 'account', role: ['decision_maker'] })).toBe(1);
    expect(await preview({ type: 'account', industry: ['retail'], size: ['51_200'], scoreAtLeast: 1 })).toBe(3);
    expect(await preview({ type: 'account', inAccount: false })).toBe(1); // Arun, removed
    expect(await preview({ type: 'account', scoreAtLeast: 100 })).toBe(0);
    await owner.post('/v1/segments/preview').send({ rules: rules({ type: 'account', inAccount: false, role: ['user'] }) }).expect(400);
    await owner.post('/v1/segments/preview').send({ rules: rules({ type: 'account', role: ['boss'] }) }).expect(400);
  });

  it('Agency sees accounts with members in their brands, and only those members', async () => {
    const seen = (await agency.get(`/v1/accounts/${accountId}`).expect(200)).body;
    expect(seen.members.map((member: { contactId: string }) => member.contactId).sort()).toEqual([people.ravi, people.gmail].sort());
    expect(seen.hiddenMembers).toBe(1);
    const kidsOnly = (await owner.post('/v1/accounts').send({ name: `Kids only ${tag}` }).expect(201)).body;
    await create('kid', { firstName: 'Kiran', email: `kiran.${tag}@example.in`, brandIds: [kids] });
    await owner.post(`/v1/accounts/${kidsOnly.id}/members`).send({ contactId: people.kid }).expect(201);
    await agency.get(`/v1/accounts/${kidsOnly.id}`).expect(404);
    expect((await agency.get('/v1/accounts').expect(200)).body.items.some((item: { id: string }) => item.id === kidsOnly.id)).toBe(false);
    await agency.post(`/v1/accounts/${accountId}/members`).send({ contactId: people.kid }).expect(400);
  });

  it('delete archives the account and unlinks its members (audited)', async () => {
    await owner.delete(`/v1/accounts/${accountId}`).expect(200);
    await owner.get(`/v1/accounts/${accountId}`).expect(404);
    const left = (await asAdmin((db) => db.query('SELECT count(*)::int AS n FROM cdp.account_members WHERE account_id = $1', [accountId]))).rows[0];
    expect(left.n).toBe(0);
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE record_type = 'account' AND record_id = $1 ORDER BY occurred_at`, [accountId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'delete']);
  });
});
