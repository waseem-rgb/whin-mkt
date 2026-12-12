// M26-01: per-person content blocks over the API — made per brand (content:edit; audited;
// campaigns:view reads), validated (the default last), Draft → Live ⇄ Paused → Archived; the
// version chosen per person (rules on M24 predictions and segments, the default without profiling
// consent, the always-on control group), previewed with why (contacts:view); filled into emails at
// send time after the guard and the Governor; given at open time through the SDK, where a public key
// cannot name another person; and each decision's outcome recorded once by the outcomes loop.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_EMAIL, SEED_SENDS } from '../../../scripts/seed-email.ts';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from '../email/delivery.js';
import { SendDispatcher } from '../email/send-dispatcher.js';
import { parseTemplate } from '../content/template-rules.js';
import { DecisionsService } from './decisions.service.js';
import { anonymous, chooseVariant, inControl, type Variant } from './personal-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const text = (title: string) => ({ en: { title, text: `${title} text` } });

describe('M26-01 per-person content blocks', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let home: string;
  let segment: string;
  let topPerson: string;
  let segmentPerson: string;
  let plainPerson: string;
  let noProfiling: string;
  const people: Record<string, { email: string; firstName: string }> = {};

  async function person(options: { profiling: boolean; band?: 'top' | 'middle' | 'low' }) {
    const firstName = `Block${unique()}`;
    const email = `${firstName.toLowerCase()}@example.in`;
    const id = (await owner.post('/v1/contacts').send({ firstName, email, brandIds: [home] }).expect(201)).body.id as string;
    await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
    if (options.profiling) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    if (options.band) await asAdmin((admin) => admin.query(`INSERT INTO predict.customer_values (tenant_id, contact_id, currency, clv_band) VALUES ($1, $2, 'INR', $3)`, [LOTUS_ID, id, options.band]));
    people[id] = { email, firstName };
    return id;
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    segment = (await owner.post('/v1/lists').send({ name: `Block list ${unique()}`, brandId: home }).expect(201)).body.id;
    topPerson = await person({ profiling: true, band: 'top' });
    segmentPerson = await person({ profiling: true, band: 'low' });
    plainPerson = await person({ profiling: true });
    noProfiling = await person({ profiling: false, band: 'top' });
    await owner.post(`/v1/lists/${segment}/members`).send({ contactIds: [segmentPerson] }).expect(200);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  const variants = () => [
    { name: 'Top customers', rule: { kind: 'clv_band', value: 'top' }, content: text('For our best customers') },
    { name: 'On the list', rule: { kind: 'segment', value: segment }, content: { en: { title: 'List picks', text: 'Picked for the list', button: 'Shop', url: 'https://lotus.example/list' }, ar: { title: 'مختارات', text: 'لك' } } },
    { name: 'Everyone', rule: { kind: 'default' }, content: text('New this week') },
  ];

  it('pure rules: the default without profiling consent; the control group is stable and about its share', () => {
    const block = { id: 'b-1', control_pct: 10, variants: variants() as unknown as Variant[] };
    const someone = { ...anonymous('en'), contactId: 'c-1', profiling: true, clvBand: 'top' as const };
    expect(chooseVariant(block, { ...someone, profiling: false }, 'c-1')).toMatchObject({ arm: 'default', variant: { name: 'Everyone' } });
    let inside = 0;
    for (let index = 0; index < 4000; index += 1) if (inControl('b-1', `person-${index}`, 10)) inside += 1;
    expect(inside / 4000).toBeGreaterThan(0.08);
    expect(inside / 4000).toBeLessThan(0.12);
    expect(inControl('b-1', 'person-7', 10)).toBe(inControl('b-1', 'person-7', 10));
    // The template accepts the personal variables (email only), not other names.
    expect(parseTemplate('Hi {{block_hero|Our picks}} {{reco_top}} {{offer_checkout}}').problems).toEqual([]);
    expect(parseTemplate('{{blocks_hero}} {{block_X}}').problems.map((problem) => problem.code)).toEqual(['template_variable_unknown', 'template_syntax_invalid']);
  });

  it('made per brand (content:edit), validated, audited; campaigns:view reads; Draft → Live ⇄ Paused → Archived', async () => {
    await viewer.post('/v1/personal/blocks').send({ brandId: home, key: 'hero', name: 'x', variants: variants() }).expect(403);
    const bad = (
      await owner
        .post('/v1/personal/blocks')
        .send({ brandId: home, key: 'Hero!', name: '', controlPct: 80, variants: [{ name: 'Everyone', rule: { kind: 'default' }, content: text('x') }, { name: 'Top', rule: { kind: 'clv_band', value: 'gold' }, content: { en: { title: '', text: 'x', button: 'Go' } } }] })
        .expect(400)
    ).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['key', 'name', 'controlPct', 'variants.0.rule.kind', 'variants.1.rule.kind', 'variants.1.rule.value', 'variants.1.content.en.title', 'variants.1.content.en.url']));
    const key = `hero_${unique()}`;
    const made = (await marketer.post('/v1/personal/blocks').send({ brandId: home, key, name: 'Home hero', variants: variants() }).expect(201)).body;
    expect(made).toMatchObject({ status: 'draft', controlPct: 10, variable: `{{block_${key}}}` });
    expect((await owner.post('/v1/personal/blocks').send({ brandId: home, key, name: 'Again', variants: variants() }).expect(409)).body.error.code).toBe('personal_key_taken');
    expect((await viewer.get(`/v1/personal/blocks?brandId=${home}`).expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(made.id);
    await owner.post(`/v1/personal/blocks/${made.id}/status`).send({ status: 'paused' }).expect(409);
    await owner.post(`/v1/personal/blocks/${made.id}/status`).send({ status: 'live' }).expect(200);
    await owner.put(`/v1/personal/blocks/${made.id}`).send({ name: 'Home hero banner' }).expect(200);
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'personal_block' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, made.id]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update', 'update']);
    await owner.post(`/v1/personal/blocks/${made.id}/status`).send({ status: 'archived' }).expect(200);
    expect((await owner.put(`/v1/personal/blocks/${made.id}`).send({ name: 'x' }).expect(409)).body.error.code).toBe('personal_archived');
  });

  it('preview for a person shows the version and why (contacts:view); the default without profiling consent', async () => {
    const block = (await owner.post('/v1/personal/blocks').send({ brandId: home, key: `pv_${unique()}`, name: 'Preview', controlPct: 5, variants: variants() }).expect(201)).body;
    await viewer.get(`/v1/personal/blocks/${block.id}/preview?contact=${topPerson}`).expect(403);
    const top = (await owner.get(`/v1/personal/blocks/${block.id}/preview?contact=${topPerson}`).expect(200)).body;
    const expected = inControl(block.id, topPerson, 5) ? { arm: 'control', version: { name: 'Everyone' } } : { arm: 'personal', version: { name: 'Top customers' }, reason: { code: 'rule_fits' } };
    expect(top).toMatchObject(expected);
    expect((await owner.get(`/v1/personal/blocks/${block.id}/preview?contact=${encodeURIComponent(people[noProfiling]!.email.toUpperCase())}`).expect(200)).body).toMatchObject({ arm: 'default', version: { name: 'Everyone' }, reason: { code: 'no_profiling' }, person: { profiling: false, clvBand: null } });
    const listed = (await owner.get(`/v1/personal/blocks/${block.id}/preview?contact=${segmentPerson}`).expect(200)).body;
    if (listed.arm === 'personal') expect(listed.version.name).toBe('On the list');
  });

  it('at send time: each recipient gets their version after the guard and the Governor; decisions logged; outcomes recorded once', async () => {
    const key = `mail_${unique()}`;
    const block = (await owner.post('/v1/personal/blocks').send({ brandId: home, key, name: 'Mail block', controlPct: 5, variants: variants() }).expect(201)).body;
    await owner.post(`/v1/personal/blocks/${block.id}/status`).send({ status: 'live' }).expect(200);
    const item = (
      await asAdmin((admin) =>
        admin.query(
          `WITH i AS (INSERT INTO content.items (tenant_id, kind, brand_id, name, channel, language, category) VALUES ($1, 'template', $2, $3, 'email', 'en', 'promotional') RETURNING id)
           INSERT INTO content.item_versions (tenant_id, item_id, version, body, status) SELECT $1, id, 1, $4, 'approved' FROM i RETURNING item_id`,
          [LOTUS_ID, home, `Personal ${unique()}`, JSON.stringify({ subject: 'Hello {{first_name}}', body: `Hello {{first_name}}.\n\n{{block_${key}|Our picks}}\n\nUnsubscribe: {{unsubscribe_link}}` })],
        ),
      )
    ).rows[0].item_id;
    const list = (await owner.post('/v1/lists').send({ name: `Block send ${unique()}`, brandId: home }).expect(201)).body.id;
    const audience = [topPerson, segmentPerson, plainPerson, noProfiling];
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: audience }).expect(200);
    const send = (
      await marketer
        .post('/v1/email/sends')
        .send({ brandId: home, name: `Block send ${unique()}`, templateId: item, templateVersion: 1, domainId: SEED_EMAIL.lotusHomeDomain, fromLocal: 'offers', fromName: 'Lotus Home', segmentId: list, offer: { offer_code: 'X1', store_link: 'https://lotus.example/s' } })
        .expect(201)
    ).body;
    expect(SEED_SENDS.template).toBeTruthy();
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    const delivery = app.get<DefaultEmailDelivery>(EMAIL_DELIVERY);
    const before = delivery.captured.length;
    await app.get(SendDispatcher).runEverywhere({ sleep: async () => {} });
    const mailTo = (id: string) => delivery.captured.slice(before).find((mail: CapturedEmail) => mail.envelope.to.includes(people[id]!.email))!;
    const html = (id: string) => mailTo(id).message.html as string;
    expect(html(noProfiling)).toContain('New this week');
    expect(html(plainPerson)).toContain('New this week');
    if (!inControl(block.id, topPerson, 5)) expect(html(topPerson)).toContain('For our best customers');
    if (!inControl(block.id, segmentPerson, 5)) expect(html(segmentPerson)).toContain('List picks');
    const logged = (await asAdmin((admin) => admin.query(`SELECT contact_id, arm, channel, latency_ms::float AS ms FROM personal.decisions WHERE subject_id = $1 ORDER BY decided_at`, [block.id]))).rows;
    expect(logged).toHaveLength(4);
    expect(logged.find((row) => row.contact_id === noProfiling)).toMatchObject({ arm: 'default', channel: 'email' });
    expect(logged.every((row) => row.ms >= 0 && row.ms < 1000)).toBe(true);
    // A purchase 2 days later is the outcome of the top person's decision, recorded once.
    await asAdmin((admin) => admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, amount, currency, source, summary) VALUES ($1, $2, 'purchase', now() + interval '2 days', 1500, 'INR', 'manual', '{}')`, [LOTUS_ID, topPerson]));
    const later = new Date(Date.now() + 8 * 86_400_000);
    const decisions = app.get(DecisionsService);
    expect(await decisions.evaluate(LOTUS_ID, later)).toBeGreaterThanOrEqual(4);
    expect(await decisions.evaluate(LOTUS_ID, later)).toBe(0);
    const outcomes = (await asAdmin((admin) => admin.query(`SELECT contact_id, converted_at IS NOT NULL AS bought, revenue::text AS revenue FROM personal.decisions WHERE subject_id = $1`, [block.id]))).rows;
    expect(outcomes.find((row) => row.contact_id === topPerson)).toMatchObject({ bought: true, revenue: '1500.00' });
    expect(outcomes.find((row) => row.contact_id === plainPerson)).toMatchObject({ bought: false, revenue: null });
  });

  it('journey and auto-reply editors are told when an email template uses personal variables (they send fallbacks)', async () => {
    const template = async (name: string, body: string) =>
      (
        await asAdmin((admin) =>
          admin.query(
            `WITH i AS (INSERT INTO content.items (tenant_id, kind, brand_id, name, channel, language, category) VALUES ($1, 'template', $2, $3, 'email', 'en', 'service') RETURNING id)
             INSERT INTO content.item_versions (tenant_id, item_id, version, body, status) SELECT $1, id, 1, $4, 'approved' FROM i RETURNING item_id`,
            [LOTUS_ID, home, name, JSON.stringify({ subject: 'Hello', body })],
          ),
        )
      ).rows[0].item_id as string;
    const personal = await template(`Uses blocks ${unique()}`, 'Hi.\n\n{{block_hero|Our picks}}');
    const plain = await template(`Plain ${unique()}`, 'Your code {{offer_code}} at {{store_link}}');
    const journeys = (await owner.get('/v1/journeys/options').expect(200)).body.templates as { id: string; personal: boolean }[];
    expect(journeys.find((item) => item.id === personal)!.personal).toBe(true);
    expect(journeys.find((item) => item.id === plain)!.personal).toBe(false);
    const replies = (await owner.get(`/v1/leads/auto-replies?brandId=${home}`).expect(200)).body.options.email as { id: string; personal: boolean }[];
    expect(replies.find((item) => item.id === personal)!.personal).toBe(true);
    expect(replies.find((item) => item.id === plain)!.personal).toBe(false);
  });

  it('at open time through the SDK; a public key cannot name another person', async () => {
    const key = `web_${unique()}`;
    const block = (await owner.post('/v1/personal/blocks').send({ brandId: home, key, name: 'Web block', controlPct: 5, variants: variants() }).expect(201)).body;
    await owner.post(`/v1/personal/blocks/${block.id}/status`).send({ status: 'live' }).expect(200);
    const serverKey = (await owner.post('/v1/cdp/sources').send({ name: `Block server ${unique()}`, platform: 'server', brandId: home }).expect(201)).body.key;
    const webKey = (await owner.post('/v1/cdp/sources').send({ name: `Block web ${unique()}`, platform: 'javascript', brandId: home }).expect(201)).body.key;
    const pub = (body: unknown, key: string) => request(app.getHttpServer()).post('/v1/public/cdp/block').set('Authorization', `Bearer ${key}`).send(JSON.stringify(body));
    const userId = `blk-${unique()}`;
    await request(app.getHttpServer()).post('/v1/public/cdp/events').set('Authorization', `Bearer ${serverKey}`).send(JSON.stringify({ type: 'identify', userId, traits: { email: people[segmentPerson]!.email }, context: { consent: { analytics: true, marketing: true } } })).expect(200);
    await pub({ key: 'Bad Key' }, serverKey).expect(400);
    await pub({ key }, 'whcdp_' + 'x'.repeat(43)).expect(401);
    expect((await pub({ key: 'nothing_here' }, serverKey).expect(200)).body).toEqual({ block: null });
    const server = (await pub({ key, userId, language: 'ar' }, serverKey).expect(200)).body.block;
    if (!inControl(block.id, segmentPerson, 5)) expect(server).toMatchObject({ title: 'مختارات', dir: 'rtl', language: 'ar' });
    expect(server.decisionId).toMatch(/^[0-9a-f-]{36}$/);
    // A browser key naming the same user id gets the default, and nothing about the person.
    const web = (await pub({ key, userId, anonymousId: `anon-${unique()}` }, webKey).expect(200)).body.block;
    expect(web).toMatchObject({ title: 'New this week', dir: 'ltr' });
    expect(Object.keys(web).sort()).toEqual(['button', 'decisionId', 'dir', 'imageUrl', 'language', 'text', 'title', 'url']);
  });
});
