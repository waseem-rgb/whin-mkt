// M07-03, M07-05, M07-06: WhatsApp broadcasts and SMS campaigns through the API — the set-up page's
// options, the audience with its exclusions (consent filter, DND, wrong sender, DLT wording), the
// cost estimate from the rate card in decimals, the campaign budget (over → refused), the India DLT
// and UAE rules (AD- sender, local entity, opt-out line, the 09:00–18:00 window moving the start),
// the dispatcher with an injected clock (only this test's broadcasts), stats, report, CSV, the actual
// cost charged to the campaign once, tracked clicks, roles and company isolation. Every row this file
// makes is removed afterwards; seeded rows it changes are put back.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_BROADCASTS, SEED_DLT_PROMO, SEED_LOTUS_SMS_DLT_TEXT, SEED_MESSAGING, SEED_WHATSAPP_TEMPLATES } from '../../../scripts/seed-messaging.ts';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { localOf } from '../email/sends.service.js';
import { MAILER } from '../identity/mailer.js';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { BroadcastDispatcher } from './broadcast-dispatcher.js';
import { unitsToAmount } from './broadcast-rules.js';
import { BroadcastsService } from './broadcasts.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const indianMobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const uaeMobile = () => `+97155${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`;
const noSleep = async () => {};
const DND_CONTACT = 'c0c00000-0000-4000-8000-200000000022'; // Lotus Home, SMS consent, number on the NCPR (mock)

/** "YYYY-MM-DDTHH:mm" for a wall-clock time `days` after today in a zone (never the time of day now). */
function localAt(zone: string, days: number, hhmm: string): string {
  const today = localOf(new Date(), zone).slice(0, 10);
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.toISOString().slice(0, 10)}T${hhmm}`;
}

describe('WhatsApp broadcasts and SMS campaigns (M07-03, M07-05, M07-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;
  let desertBrand: string;
  let ownerId: string;
  const made: string[] = [];
  const campaigns: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAILER).useValue(mailer).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    desertBrand = ((await desert.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Desert Bloom')!.id;
    ownerId = (await asAdmin((client) => client.query(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_OWNER]))).rows[0].id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM spend.entries WHERE broadcast_id = ANY($1::uuid[]) OR campaign_id = ANY($2::uuid[])', [made, campaigns]);
      await client.query('DELETE FROM messaging.broadcast_clicks WHERE broadcast_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM messaging.broadcast_links WHERE broadcast_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM messaging.broadcast_recipients WHERE broadcast_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM messaging.provider_events WHERE provider_message_id IN (SELECT provider_message_id FROM messaging.messages WHERE broadcast_id = ANY($1::uuid[]))', [made]);
      await client.query('DELETE FROM messaging.messages WHERE broadcast_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM messaging.broadcasts WHERE id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM campaigns.activities WHERE campaign_id = ANY($1::uuid[])', [campaigns]);
      await client.query('DELETE FROM campaigns.campaigns WHERE id = ANY($1::uuid[])', [campaigns]);
    });
    await app.close();
  });

  /** A new list of `count` Lotus Home people with consent for the channel, plus `without` people without it. */
  async function listOf(agent: request.Agent, brandId: string, channel: 'whatsapp' | 'sms', count: number, options: { without?: number; phone?: () => string; extra?: string[] } = {}) {
    const list = (await agent.post('/v1/lists').send({ name: `Broadcast test ${unique()}`, brandId }).expect(201)).body.id as string;
    const people: string[] = [];
    for (let index = 0; index < count + (options.without ?? 0); index += 1) {
      const person = (
        await agent
          .post('/v1/contacts')
          .send({ firstName: `Guest${unique()}`, phone: (options.phone ?? indianMobile)(), brandIds: [brandId], language: 'en' })
          .expect(201)
      ).body;
      if (index < count) await agent.post(`/v1/contacts/${person.id}/consent`).send({ purpose: channel, status: 'given' }).expect(201);
      people.push(person.id);
    }
    await agent
      .post(`/v1/lists/${list}/members`)
      .send({ contactIds: [...people, ...(options.extra ?? [])] })
      .expect(200);
    return list;
  }

  async function create(agent: request.Agent, body: Record<string, unknown>, status = 201) {
    const response = await agent.post('/v1/messaging/broadcasts').send(body).expect(status);
    if (status === 201) made.push(response.body.id);
    return response.body;
  }

  /** A running campaign with a WhatsApp activity and a small budget (INR). */
  async function campaignWithBudget(budget: string) {
    return asAdmin(async (client) => {
      const campaign = (
        await client.query<{ id: string }>(
          `INSERT INTO campaigns.campaigns (tenant_id, brand_id, name, objective, channels, budget, currency, status, owner_id, owner_name) VALUES ($1, $2, $3, 'sales', '{whatsapp}', $4, 'INR', 'running', $5, 'Owner') RETURNING id`,
          [LOTUS_ID, home, `Broadcast budget ${unique()}`, budget, ownerId],
        )
      ).rows[0]!.id;
      campaigns.push(campaign);
      const activity = (
        await client.query<{ id: string }>(
          `INSERT INTO campaigns.activities (tenant_id, campaign_id, type, name, status, starts_at, ends_at, owner_id, owner_name, utm_source, utm_medium, utm_campaign, utm_content)
           VALUES ($1, $2, 'whatsapp', 'Greeting', 'scheduled', now(), now() + interval '30 days', $3, 'Owner', 'whatsapp', 'message', 'test', 'greeting') RETURNING id`,
          [LOTUS_ID, campaign, ownerId],
        )
      ).rows[0]!.id;
      return { campaign, activity };
    });
  }

  const whatsapp = (segmentId: string, extra: Record<string, unknown> = {}) => ({
    channel: 'whatsapp',
    brandId: home,
    name: `Greeting ${unique()}`,
    templateId: SEED_WHATSAPP_TEMPLATES.lotusDiwali,
    numberId: SEED_MESSAGING.lotusNumber,
    segmentId,
    offer: { offer_code: 'FEST20', offer_end_date: '15 December' },
    ...extra,
  });

  const indiaSms = (segmentId: string, extra: Record<string, unknown> = {}) => ({
    channel: 'sms',
    brandId: home,
    name: `Diwali SMS ${unique()}`,
    templateId: SEED_BROADCASTS.lotusSmsTemplate,
    sender: 'LOTUSH-P',
    category: 'promotional',
    segmentId,
    offer: { offer_code: 'TEST10', store_link: 'https://lotus.example/diwali' },
    ...extra,
  });

  it('the set-up page offers the brand’s numbers, sender names with their types, approved templates with Meta and DLT state', async () => {
    const options = (await marketer.get('/v1/messaging/broadcast-options').expect(200)).body;
    expect(options).toMatchObject({ country: 'IN', currency: 'INR', categories: { whatsapp: ['marketing', 'utility', 'authentication'] } });
    const lotusHome = options.brands.find((brand: { id: string }) => brand.id === home);
    expect(lotusHome.whatsapp.numbers.map((number: { id: string }) => number.id)).toContain(SEED_MESSAGING.lotusNumber);
    expect(lotusHome.sms.senders).toEqual([
      { name: 'LOTUSH', type: 'transactional', dltHeaderId: expect.any(String) },
      { name: 'LOTUSH-P', type: 'promotional', dltHeaderId: SEED_DLT_PROMO.headerId },
    ]);
    const sms = options.templates.find((item: { id: string }) => item.id === SEED_BROADCASTS.lotusSmsTemplate);
    expect(sms).toMatchObject({ channel: 'sms', dltTemplateId: SEED_DLT_PROMO.templateId, dltText: SEED_LOTUS_SMS_DLT_TEXT });
    const diwali = options.templates.find((item: { id: string }) => item.id === SEED_WHATSAPP_TEMPLATES.lotusDiwali);
    expect(diwali).toMatchObject({ whatsappCategory: 'marketing', meta: { status: 'approved' } });
    // Agency: their brands only; Viewer cannot set up.
    const agencyOptions = (await agency.get('/v1/messaging/broadcast-options').expect(200)).body;
    expect(agencyOptions.brands.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home']);
    await viewer.get('/v1/messaging/broadcast-options').expect(403);
  });

  it('QA-14 (WD-227): a broadcast outside a campaign over the sender\u2019s audience limit waits for approval; approved, it goes out', async () => {
    const [before] = (await asAdmin((client) => client.query<{ max_audience: number | null; max_spend: string | null }>(`SELECT max_audience, max_spend::text FROM identity.approval_limits WHERE tenant_id = $1 AND role = 'marketer'`, [LOTUS_ID]))).rows;
    await owner.put('/v1/roles/marketer/limits').send({ maxAudience: 1, maxSpend: before ? before.max_spend : '1000000' }).expect(200);
    try {
      const list = await listOf(owner, home, 'whatsapp', 2);
      const draft = await create(marketer, whatsapp(list));
      const at = localAt('Asia/Kolkata', 1, '11:00');
      const waiting = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at, timeZone: 'Asia/Kolkata' }).expect(200)).body;
      expect(waiting).toMatchObject({ status: 'awaiting_approval', can: { cancel: true } });
      const dispatcher = app.get(BroadcastDispatcher);
      const due = new Date(new Date(waiting.scheduledAt).getTime() + 1000);
      expect(await dispatcher.runCompany(LOTUS_ID, { now: due, sleep: noSleep, only: [draft.id] })).toBe(0);
      const requestId = (await asAdmin((client) => client.query<{ inbox_request_id: string }>(`SELECT inbox_request_id FROM messaging.broadcasts WHERE id = $1`, [draft.id]))).rows[0]!.inbox_request_id;
      await owner.post(`/v1/inbox/${requestId}/approve`).send({}).expect(200);
      expect((await marketer.get(`/v1/messaging/broadcasts/${draft.id}`).expect(200)).body).toMatchObject({ status: 'scheduled', scheduledLocal: at });
      expect(await dispatcher.runCompany(LOTUS_ID, { now: due, sleep: noSleep, only: [draft.id] })).toBe(2);
    } finally {
      if (before) await owner.put('/v1/roles/marketer/limits').send({ maxAudience: before.max_audience, maxSpend: before.max_spend }).expect(200);
      else await asAdmin((client) => client.query(`DELETE FROM identity.approval_limits WHERE tenant_id = $1 AND role = 'marketer'`, [LOTUS_ID]));
    }
  });

  it('QA-16: a finished broadcast keeps its final totals on its row; the list shows the same numbers either way', async () => {
    const listed = async () => (await viewer.get('/v1/messaging/broadcasts').expect(200)).body.items.find((item: { id: string }) => item.id === SEED_BROADCASTS.lotusWhatsApp);
    const stored = async () => (await asAdmin((client) => client.query(`SELECT final_sent, final_total FROM messaging.broadcasts WHERE id = $1`, [SEED_BROADCASTS.lotusWhatsApp]))).rows[0];
    // Seeded already finished: counted live until the row is next updated.
    expect(await listed()).toMatchObject({ sent: 5, total: 6 });
    await asAdmin((client) => client.query(`UPDATE messaging.broadcasts SET updated_at = now() WHERE id = $1`, [SEED_BROADCASTS.lotusWhatsApp]));
    expect(await stored()).toEqual({ final_sent: 5, final_total: 6 });
    expect(await listed()).toMatchObject({ sent: 5, total: 6 });
  });

  it('M07-03: the seeded sent broadcast shows delivery, read, clicks, replies, opt-outs and its actual cost charged to the campaign', async () => {
    const report = (await viewer.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}/report`).expect(200)).body;
    expect(report).toMatchObject({ channel: 'whatsapp', status: 'sent', campaign: { name: expect.any(String) } });
    expect(report.stats).toMatchObject({ total: 6, sent: 5, skipped: 1, delivered: 4, read: 2, undelivered: 1, clicked: 2, replied: 2, optedOut: 1 });
    expect(report.actual).toEqual([{ currency: 'INR', amount: '4.3155', messages: 5 }]);
    expect(report.spend).toMatchObject({ amount: '4.3155', currency: 'INR' });
    expect(report.reasons).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'skipped', reason: 'consent_withdrawn', count: 1 })]));
    // Viewers see masked numbers.
    const people = (await viewer.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}/recipients`).expect(200)).body.items;
    expect(people).toHaveLength(6);
    expect(people.every((item: { phone: string | null }) => !item.phone || item.phone.includes('•'))).toBe(true);
    const csv = await viewer.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}/report.csv`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\r\n')[0]).toBe('phone,country,status,reason,due_at,moved_to_window,sent_at,delivery,clicked,replied,opted_out,parts,cost,currency');
    expect(csv.text.trim().split('\r\n')).toHaveLength(7);
  });

  it('M07-03: consent filter, cost = recipients × Meta rate for country and category, budget check; the dispatcher sends once and charges the campaign once', async () => {
    const list = await listOf(owner, home, 'whatsapp', 3, { without: 1 });
    const { campaign, activity } = await campaignWithBudget('1.0000');
    const draft = await create(marketer, whatsapp(list, { activityId: activity }));
    expect(draft).toMatchObject({ status: 'draft', category: 'marketing', campaign: { id: campaign }, template: { approved: true, meta: { status: 'approved' } } });
    expect(draft.breakdown).toMatchObject({ members: 4, noConsent: 1, willSend: 3, dnd: 0 });
    expect(draft.estimate).toMatchObject({ lines: [{ currency: 'INR', amount: '2.5893', messages: 3 }], unpriced: 0, recipients: 3, source: 'meta_rate_card' });
    expect(draft.estimate.rateCardSyncedAt).toEqual(expect.any(String));
    expect(draft.budget).toMatchObject({ status: 'over', estimate: '2.5893', remaining: '1.0000', currency: 'INR' });

    // Over the campaign budget: refused (WD-51).
    const at = localAt('Asia/Kolkata', 1, '11:00');
    const refused = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at }).expect(409)).body;
    expect(refused.error.code).toBe('messaging_broadcast_over_budget');
    await asAdmin((client) => client.query(`UPDATE campaigns.campaigns SET budget = 100 WHERE id = $1`, [campaign]));
    const scheduled = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at, timeZone: 'Asia/Kolkata' }).expect(200)).body;
    expect(scheduled).toMatchObject({ status: 'scheduled', scheduledLocal: at, budget: { status: 'within', remaining: '100.0000' } });

    // The dispatcher with an injected clock (only this broadcast): once, then never again.
    const dispatcher = app.get(BroadcastDispatcher);
    const due = new Date(new Date(scheduled.scheduledAt).getTime() + 1000);
    expect(await dispatcher.runCompany(LOTUS_ID, { now: due, sleep: noSleep, only: [draft.id] })).toBe(3);
    expect(await dispatcher.runCompany(LOTUS_ID, { now: new Date(due.getTime() + 60_000), sleep: noSleep, only: [draft.id] })).toBe(0);
    const report = (await marketer.get(`/v1/messaging/broadcasts/${draft.id}/report`).expect(200)).body;
    expect(report).toMatchObject({ status: 'sent', stats: { total: 3, sent: 3 } });
    expect(report.actual).toEqual([{ currency: 'INR', amount: '2.5893', messages: 3 }]);
    expect(report.spend).toMatchObject({ amount: '2.5893', currency: 'INR' });
    const entries = await asAdmin(async (client) => (await client.query(`SELECT amount::text, campaign_id, vendor, status FROM spend.entries WHERE broadcast_id = $1`, [draft.id])).rows);
    expect(entries).toEqual([{ amount: '2.5893', campaign_id: campaign, vendor: 'WhatsApp messages', status: 'actual' }]);
    // Each message kept its guard result and its cost; the message is linked to the broadcast.
    const messages = await asAdmin(async (client) => (await client.query(`SELECT cost::text, currency, compliance->>'decision' AS decision, campaign_id FROM messaging.messages WHERE broadcast_id = $1`, [draft.id])).rows);
    expect(messages).toHaveLength(3);
    expect(messages.every((row) => row.cost === '0.8631' && row.currency === 'INR' && row.decision === 'allow' && row.campaign_id === campaign)).toBe(true);
    // Delivery and read come from the provider's webhooks (simulated here).
    const sent = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM messaging.messages WHERE broadcast_id = $1 ORDER BY id LIMIT 1`, [draft.id])).rows[0]!.id);
    await owner.post(`/v1/messaging/channels/${home}/whatsapp/simulate`).send({ type: 'read', messageId: sent }).expect(200);
    expect((await marketer.get(`/v1/messaging/broadcasts/${draft.id}`).expect(200)).body.progress).toMatchObject({ sent: 3, delivered: 1, read: 1 });

    // A tracked link of the broadcast goes through /r/<token> to the address and counts once per person.
    const service = app.get(BroadcastsService);
    const recipient = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM messaging.broadcast_recipients WHERE broadcast_id = $1 ORDER BY id LIMIT 1`, [draft.id])).rows[0]!.id);
    const linkId = await asAdmin(async (client) => (await client.query<{ id: string }>(`INSERT INTO messaging.broadcast_links (tenant_id, broadcast_id, url) VALUES ($1, $2, 'https://lotus-home.example/diwali') RETURNING id`, [LOTUS_ID, draft.id])).rows[0]!.id);
    const token = service.trackedLink(LOTUS_ID, recipient, linkId).split('/r/')[1]!;
    const http = request(app.getHttpServer());
    const first = (await http.get(`/v1/public/email/click/${token}`).expect(200)).body;
    expect(new URL(first.url).origin + new URL(first.url).pathname).toBe('https://lotus-home.example/diwali');
    await http.get(`/v1/public/email/click/${token}`).expect(200);
    expect((await marketer.get(`/v1/messaging/broadcasts/${draft.id}/report`).expect(200)).body.stats.clicked).toBe(1);

    // Audit: created, scheduled; the CSV export too.
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'messaging_broadcast' AND record_id = $1 ORDER BY occurred_at, seq`, [draft.id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'schedule']));
  });

  it('M07-05: India SMS — sender of the right type, DND/NCPR excluded, provider rate × parts, the DLT wording must match, a DLT template id is required', async () => {
    const list = await listOf(owner, home, 'sms', 2, { without: 1, extra: [DND_CONTACT] });
    // A transactional header cannot carry a promotional SMS.
    const wrong = (await marketer.post('/v1/messaging/broadcasts').send(indiaSms(list, { sender: 'LOTUSH' })).expect(400)).body;
    expect(wrong.error.fields).toContainEqual(expect.objectContaining({ field: 'sender', code: 'sms_sender_wrong_type' }));
    const draft = await create(marketer, indiaSms(list));
    expect(draft.breakdown).toMatchObject({ members: 4, noConsent: 1, dnd: 1, willSend: 2, template: 0 });
    expect(draft.estimate).toMatchObject({ lines: [{ currency: 'INR', amount: '0.3600', messages: 2 }], parts: 2, source: 'provider_rate' });
    expect(draft.template.dlt).toEqual({ templateId: SEED_DLT_PROMO.templateId, text: SEED_LOTUS_SMS_DLT_TEXT });
    expect(draft.preview.text).toContain('Diwali sale at Lotus Home: 20% off with code TEST10. Shop https://lotus.example/diwali -LOTUSH');
    expect(draft.budget).toMatchObject({ status: 'no_budget' });

    try {
      // The registered wording changes: the message no longer matches, nobody can receive it.
      await owner.put(`/v1/messaging/dlt-templates/${SEED_BROADCASTS.lotusSmsTemplate}`).send({ dltTemplateId: SEED_DLT_PROMO.templateId, registeredText: 'Hi {#var#}, Diwali sale: 30% off. -LOTUSH' }).expect(200);
      const mismatch = (await marketer.get(`/v1/messaging/broadcasts/${draft.id}`).expect(200)).body;
      // Excluded by their first blocking reason: the wording (the NCPR number too).
      expect(mismatch.breakdown).toMatchObject({ template: 3, dnd: 0, willSend: 0 });
      const blocked = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at: localAt('Asia/Kolkata', 1, '11:00') }).expect(409)).body;
      expect(blocked.error.code).toBe('compliance_all_blocked');
      // Without a DLT template id it cannot be scheduled at all.
      await asAdmin((client) => client.query('UPDATE content.items SET dlt_template_id = NULL, dlt_template_text = NULL WHERE id = $1', [SEED_BROADCASTS.lotusSmsTemplate]));
      expect((await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at: localAt('Asia/Kolkata', 1, '11:00') }).expect(409)).body.error.code).toBe('messaging_dlt_template_missing');
      // Only integrations:manage saves DLT registrations; the id has 10–25 digits.
      await marketer.put(`/v1/messaging/dlt-templates/${SEED_BROADCASTS.lotusSmsTemplate}`).send({ dltTemplateId: SEED_DLT_PROMO.templateId, registeredText: SEED_LOTUS_SMS_DLT_TEXT }).expect(403);
      await owner.put(`/v1/messaging/dlt-templates/${SEED_BROADCASTS.lotusSmsTemplate}`).send({ dltTemplateId: '12AB', registeredText: SEED_LOTUS_SMS_DLT_TEXT }).expect(400);
    } finally {
      await owner.put(`/v1/messaging/dlt-templates/${SEED_BROADCASTS.lotusSmsTemplate}`).send({ dltTemplateId: SEED_DLT_PROMO.templateId, registeredText: SEED_LOTUS_SMS_DLT_TEXT }).expect(200);
    }
    const templates = (await viewer.get(`/v1/messaging/channels/${home}/sms/dlt-templates`).expect(200)).body.items;
    expect(templates.find((item: { id: string }) => item.id === SEED_BROADCASTS.lotusSmsTemplate)).toMatchObject({ dltTemplateId: SEED_DLT_PROMO.templateId, matches: true });

    // Inside the 10:00–21:00 IST band: scheduled for the time asked; then cancelled back to a draft.
    const at = localAt('Asia/Kolkata', 1, '11:00');
    const scheduled = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at }).expect(200)).body;
    expect(scheduled).toMatchObject({ status: 'scheduled', scheduledLocal: at, window: null });
    expect((await marketer.post(`/v1/messaging/broadcasts/${draft.id}/cancel`).expect(200)).body.status).toBe('draft');
  });

  it('M07-05: an India promotional SMS asked for after 21:00 starts at 10:00 the next day (the pack’s band), shown on the page', async () => {
    const list = await listOf(owner, home, 'sms', 1);
    const draft = await create(marketer, indiaSms(list));
    const at = localAt('Asia/Kolkata', 1, '22:30');
    const scheduled = (await marketer.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at }).expect(200)).body;
    expect(scheduled.scheduledLocal).toBe(`${localAt('Asia/Kolkata', 2, '10:00')}`);
    expect(scheduled.window).toMatchObject({ moved: 1, timeZone: 'Asia/Kolkata', start: '10:00', end: '21:00' });
    await marketer.post(`/v1/messaging/broadcasts/${draft.id}/cancel`).expect(200);
  });

  it('M07-06: UAE — AD- sender, opt-out line added, DNCR scrubbed, local entity required, after 18:00 moved to the next 09:00', async () => {
    const list = await listOf(desert, desertBrand, 'sms', 2, { phone: uaeMobile });
    const body = {
      channel: 'sms',
      brandId: desertBrand,
      name: `Weekend SMS ${unique()}`,
      templateId: SEED_BROADCASTS.desertSmsTemplate,
      sender: 'AD-DESERT',
      category: 'promotional',
      segmentId: list,
      offer: { offer_code: 'WEEKEND15', offer_end_date: 'Sunday' },
    };
    // A promotional SMS from the transactional name is refused.
    expect((await desert.post('/v1/messaging/broadcasts').send({ ...body, sender: 'DESERTBLOOM' }).expect(400)).body.error.fields).toContainEqual(expect.objectContaining({ field: 'sender', code: 'sms_sender_wrong_type' }));
    const draft = await create(desert, body);
    expect(draft).toMatchObject({ country: 'AE', currency: 'AED', localEntity: { status: 'verified' }, template: { dlt: { templateId: null } } });
    expect(draft.preview).toMatchObject({ optOutAdded: true });
    expect(draft.preview.text.endsWith('\nTo stop, send B to 7726')).toBe(true);
    expect(draft.breakdown).toMatchObject({ members: 2, willSend: 2 });
    // 0.1450 AED per part; the added line keeps it at one part each.
    expect(draft.estimate).toMatchObject({ lines: [{ currency: 'AED', amount: '0.2900', messages: 2 }], parts: 2 });

    // Asked for 19:30 Dubai time: after 18:00 → it starts at the next 09:00, shown as moved.
    const at = localAt('Asia/Dubai', 1, '19:30');
    const scheduled = (await desert.post(`/v1/messaging/broadcasts/${draft.id}/schedule`).send({ when: 'later', at, timeZone: 'Asia/Dubai' }).expect(200)).body;
    expect(scheduled.requestedAt).toBe(new Date(`${at}:00+04:00`).toISOString());
    expect(scheduled.scheduledLocal).toBe(localAt('Asia/Dubai', 2, '09:00'));
    expect(scheduled.window).toMatchObject({ moved: 2, timeZone: 'Asia/Dubai', start: '09:00', end: '18:00' });

    // The dispatcher at 09:00: each message carries the opt-out line and goes from AD-DESERT.
    const dispatcher = app.get(BroadcastDispatcher);
    const opens = new Date(new Date(scheduled.scheduledAt).getTime() + 1000);
    expect(await dispatcher.runCompany(DESERT_BLOOM_ID, { now: opens, sleep: noSleep, only: [draft.id] })).toBe(2);
    const recipients = (await desert.get(`/v1/messaging/broadcasts/${draft.id}/recipients`).expect(200)).body.items;
    expect(recipients.every((item: { status: string; moved: boolean }) => item.status === 'sent' && item.moved)).toBe(true);
    const report = (await desert.get(`/v1/messaging/broadcasts/${draft.id}/report`).expect(200)).body;
    expect(report.actual).toEqual([{ currency: 'AED', amount: '0.2900', messages: 2 }]);
    // Standalone (no campaign): nothing charged.
    expect(report.spend).toBeNull();

    // Without a verified local entity, nobody gets a promotional SMS (the setting is put back after).
    const before = await asAdmin(async (client) => (await client.query<{ sender: object }>(`SELECT sender FROM messaging.channel_settings WHERE brand_id = $1 AND channel = 'sms'`, [desertBrand])).rows[0]!.sender);
    try {
      const saved = (
        await desert
          .put(`/v1/messaging/channels/${desertBrand}/sms/sender`)
          .send({ senderId: 'AD-DESERT', headers: [{ name: 'AD-DESERT', type: 'promotional' }, { name: 'DESERTBLOOM', type: 'transactional' }], localEntity: { entityName: 'Desert Bloom Trading LLC', tradeLicence: '0000999' } })
          .expect(200)
      ).body;
      expect(saved.sms.sender.localEntity).toMatchObject({ status: 'not_verified' });
      const failed = (await desert.post(`/v1/messaging/channels/${desertBrand}/sms/local-entity/verify`).expect(200)).body;
      expect(failed.sms.sender.localEntity).toMatchObject({ status: 'failed' });
      const another = await create(desert, { ...body, name: `Weekend SMS ${unique()}` });
      expect(another.breakdown).toMatchObject({ sender: 2, willSend: 0 });
      // India's DLT fields are refused in a UAE set-up; the AD- name is checked on save.
      expect((await desert.put(`/v1/messaging/channels/${desertBrand}/sms/sender`).send({ senderId: 'AD-DESERT', dltEntityId: '1101000000000012345' }).expect(400)).body.error.fields).toContainEqual(expect.objectContaining({ field: 'dltEntityId', code: 'field_invalid' }));
      expect((await desert.put(`/v1/messaging/channels/${desertBrand}/sms/sender`).send({ headers: [{ name: 'DESERTPROMO', type: 'promotional' }] }).expect(400)).body.error.fields).toContainEqual(expect.objectContaining({ field: 'headers[0].name', code: 'sms_sender_ad_prefix' }));
    } finally {
      await asAdmin((client) => client.query(`UPDATE messaging.channel_settings SET sender = $2 WHERE brand_id = $1 AND channel = 'sms'`, [desertBrand, JSON.stringify(before)]));
    }
  });

  it('MF-1: the category comes from the template — a promotional SMS cannot go as "transactional" (India and UAE repros); the guard blocks a mismatch too', async () => {
    // India: "Diwali sale SMS (EN)" is promotional; as transactional from LOTUSH it is refused.
    const list = await listOf(owner, home, 'sms', 1, { extra: [DND_CONTACT] });
    const india = (await marketer.post('/v1/messaging/broadcasts').send(indiaSms(list, { category: 'transactional', sender: 'LOTUSH' })).expect(400)).body;
    expect(india.error.fields).toContainEqual(expect.objectContaining({ field: 'category', code: 'invalid_choice' }));
    // Without a category it takes the template's.
    const draft = await create(marketer, indiaSms(list, { category: undefined }));
    expect(draft.category).toBe('promotional');
    // A row that says otherwise (an old draft, a later journey): the guard excludes everyone, the NCPR number included.
    await asAdmin((client) => client.query(`UPDATE messaging.broadcasts SET category = 'transactional', sender = 'LOTUSH' WHERE id = $1`, [draft.id]));
    const tampered = (await marketer.get(`/v1/messaging/broadcasts/${draft.id}`).expect(200)).body;
    expect(tampered.breakdown).toMatchObject({ willSend: 0, template: 2 });
    expect(tampered.compliance.reasons.map((reason: { code: string }) => reason.code)).toContain('template_category_mismatch');
    // UAE: "Weekend offer SMS (EN)" as transactional from DESERTBLOOM is refused (no AD- sender, no opt-out line, no window).
    const uaeList = await listOf(desert, desertBrand, 'sms', 1, { phone: uaeMobile });
    const uae = (
      await desert
        .post('/v1/messaging/broadcasts')
        .send({ channel: 'sms', brandId: desertBrand, name: `Weekend ${unique()}`, templateId: SEED_BROADCASTS.desertSmsTemplate, sender: 'DESERTBLOOM', category: 'transactional', segmentId: uaeList, offer: {} })
        .expect(400)
    ).body;
    expect(uae.error.fields).toContainEqual(expect.objectContaining({ field: 'category', code: 'invalid_choice' }));
    // The guard itself: a promotional template checked as transactional is blocked.
    const check = (await marketer.post('/v1/compliance/check').send({ channel: 'sms', category: 'transactional', phone: indianMobile(), template: { status: 'approved', category: 'promotional' } }).expect(200)).body;
    expect(check.reasons.map((reason: { code: string }) => reason.code)).toContain('template_category_mismatch');
  });

  it('MF-3: two broadcasts scheduled at the same moment cannot both pass the campaign budget; Sending ones still count', async () => {
    const { activity } = await campaignWithBudget('1.0000');
    const first = await create(marketer, whatsapp(await listOf(owner, home, 'whatsapp', 1), { activityId: activity }));
    const second = await create(owner, whatsapp(await listOf(owner, home, 'whatsapp', 1), { activityId: activity }));
    expect(first.budget).toMatchObject({ status: 'within', estimate: '0.8631' });
    const at = localAt('Asia/Kolkata', 1, '11:00');
    const answers = await Promise.all([
      marketer.post(`/v1/messaging/broadcasts/${first.id}/schedule`).send({ when: 'later', at }),
      owner.post(`/v1/messaging/broadcasts/${second.id}/schedule`).send({ when: 'later', at }),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(answers.find((answer) => answer.status === 409)!.body.error.code).toBe('messaging_broadcast_over_budget');
    const statuses = await asAdmin(async (client) => (await client.query<{ status: string }>(`SELECT status FROM messaging.broadcasts WHERE id = ANY($1::uuid[]) ORDER BY status`, [[first.id, second.id]])).rows.map((row) => row.status));
    expect(statuses).toEqual(['draft', 'scheduled']);
    // Going out ("Sending"): still counted at its estimate (nothing posted yet).
    const going = answers[0]!.status === 200 ? first.id : second.id;
    const waiting = going === first.id ? second.id : first.id;
    await asAdmin((client) => client.query(`UPDATE messaging.broadcasts SET status = 'sending' WHERE id = $1`, [going]));
    expect((await marketer.get(`/v1/messaging/broadcasts/${waiting}`).expect(200)).body.budget).toMatchObject({ status: 'over', remaining: '0.1369' });
    await asAdmin((client) => client.query(`UPDATE messaging.broadcasts SET status = 'cancelled' WHERE id = $1`, [going]));
    expect((await marketer.get(`/v1/messaging/broadcasts/${waiting}`).expect(200)).body.budget).toMatchObject({ status: 'within', remaining: '1.0000' });
  });

  it('CW-5: a sent broadcast\'s "left" figure counts its own spend', async () => {
    const seeded = (await viewer.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}`).expect(200)).body;
    const expected = await asAdmin(async (client) => {
      const campaign = (await client.query<{ budget: string }>('SELECT budget::text AS budget FROM campaigns.campaigns WHERE id = $1', [seeded.campaign.id])).rows[0]!.budget;
      const spent = (await client.query<{ total: string | null }>(`SELECT sum(amount)::text AS total FROM spend.entries WHERE campaign_id = $1 AND NOT removed AND currency = 'INR'`, [seeded.campaign.id])).rows[0]!.total;
      const reserved = (await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM messaging.broadcasts WHERE campaign_id = $1 AND status IN ('scheduled', 'sending') AND id <> $2`, [seeded.campaign.id, SEED_BROADCASTS.lotusWhatsApp])).rows[0]!.count;
      return { campaign, spent, reserved };
    });
    expect(expected.spent).not.toBeNull();
    if (expected.reserved === 0) expect(seeded.budget.remaining).toBe(unitsToAmount(toUnits(normaliseAmount(expected.campaign)) - toUnits(normaliseAmount(expected.spent!))));
    expect(toUnits(seeded.budget.remaining)).toBeLessThan(toUnits(normaliseAmount(expected.campaign)));
  });

  it('the rate card: read with its source and sync time; Sync now (mock) needs integrations:manage and is audited', async () => {
    const card = (await viewer.get('/v1/messaging/rate-card').expect(200)).body;
    expect(card).toMatchObject({ source: 'mock', liveAllowed: false });
    expect(card.items).toEqual(expect.arrayContaining([{ country: 'IN', category: 'marketing', price: '0.8631', currency: 'INR', effectiveFrom: '2026-01-01' }]));
    await marketer.post('/v1/messaging/rate-card/sync').expect(403);
    const synced = (await owner.post('/v1/messaging/rate-card/sync').expect(200)).body;
    expect(synced.items.length).toBeGreaterThanOrEqual(8);
    expect(new Date(synced.syncedAt).getTime()).toBeGreaterThanOrEqual(new Date(card.syncedAt).getTime());
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE record_type = 'messaging_rate_card' AND tenant_id = $1 ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID])).rows[0]);
    expect(audit.after).toMatchObject({ source: 'mock' });
  });

  it('roles and companies: Viewer reads only; Agency only its brands; another company sees nothing', async () => {
    const list = await listOf(owner, home, 'whatsapp', 1);
    await viewer.post('/v1/messaging/broadcasts').send(whatsapp(list)).expect(403);
    await viewer.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}`).expect(200);
    const listed = (await viewer.get('/v1/messaging/broadcasts').expect(200)).body.items.map((item: { id: string }) => item.id);
    expect(listed).toEqual(expect.arrayContaining([SEED_BROADCASTS.lotusWhatsApp, SEED_BROADCASTS.lotusSms]));
    expect(listed).not.toContain(SEED_BROADCASTS.desertSms);
    // Agency: Lotus Home yes, Lotus Kids no.
    await agency.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}`).expect(200);
    expect((await agency.post('/v1/messaging/broadcasts').send(whatsapp(list, { brandId: kids })).expect(400)).body.error.fields).toContainEqual(expect.objectContaining({ field: 'brandId', code: 'invalid_choice' }));
    // Another company: not found.
    await desert.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}`).expect(404);
    await desert.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.lotusWhatsApp}/report.csv`).expect(404);
    await owner.get(`/v1/messaging/broadcasts/${SEED_BROADCASTS.desertSms}`).expect(404);
  });
});
