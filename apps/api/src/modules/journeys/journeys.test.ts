// M09-02, M09-03, M09-04 through the API and the engine: roles (Viewer reads, Agency only its brands,
// other companies 404), drafts and checks before going live, versions (running enrolments stay on
// theirs), the engine (one execution per step under double ticks, retries with back-off, waits moved
// by quiet hours, pause / resume, goals), triggers from the journey outbox (forms, Finance purchase and
// CRM stage mocks, dates, signed API enrolment, deduped by event id) and the actions (sends through
// the guard: blocked sends logged and not retried; frequency cap; fields, tags, owner, tasks,
// notifications, CRM, ad audiences with hashing and consent, signed allow-listed webhooks).
// The engine only runs this file's journeys (never the sample ones). Everything made is removed.
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SendsService } from '../email/sends.service.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { JourneyActions } from './journey-actions.js';
import { JourneyEngine } from './journey-engine.js';

const unique = () => Math.random().toString(36).slice(2, 8);
// Fake numbers only this file uses (+91 90901 xxxxx).
const phone = () => `+9190901${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;
const WELCOME = 'c0f90000-0000-4000-8000-200000000002'; // Lotus Home, "Thanks for your enquiry (EN)", service
const PROMO = 'e3a10000-0000-4000-8000-400000000001'; // Lotus Home, "Winter sale preview email (EN)", promotional
const FINANCE_KEY = 'whk_test_ab12cd34_SecretPartNeverShown_WXYZ';

type Node = { id: string; type: string; config?: Record<string, unknown> };
const flow = (nodes: Node[], extra: Record<string, unknown> = {}, edges?: { from: string; to: string; branch?: string }[]) => ({
  trigger: { kind: 'manual' },
  entry: { reEntry: 'after_exit' },
  start: nodes[0]?.id ?? null,
  nodes: nodes.map((node, index) => ({ position: { x: 0, y: index * 120 }, config: {}, ...node })),
  edges: edges ?? nodes.slice(1).map((node, index) => ({ from: nodes[index]!.id, to: node.id })),
  ...extra,
});
/** The next 12:00 in Kolkata (06:30 UTC) at least an hour from now: inside the promotional window. */
const noonIst = () => {
  const at = new Date();
  at.setUTCHours(6, 30, 0, 0);
  while (at.getTime() < Date.now() + 3_600_000) at.setUTCDate(at.getUTCDate() + 1);
  return at;
};
const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000);

describe('Journeys (M09-02, M09-03, M09-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let engine: JourneyEngine;
  let home: string;
  let kids: string;
  let marketerId: string;
  const journeys: string[] = [];
  const contacts: string[] = [];
  let settingsBefore: { cap_messages: number; cap_days: number; webhook_hosts: string[] } | undefined;
  let financeBefore: string | null = null;
  let crmBefore: string | null = null;

  const tick = (at: Date) => engine.runCompany(LOTUS_ID, at, { journeyIds: journeys });
  const createLive = async (definition: unknown, name = `Journey ${unique()}`) => {
    const made = await owner.post('/v1/journeys').send({ brandId: home, name, definition });
    if (made.status !== 201) throw new Error(`create failed: ${JSON.stringify(made.body)}`);
    const id = made.body.id as string;
    journeys.push(id);
    await owner.post(`/v1/journeys/${id}/activate`).expect(200);
    return id;
  };
  const person = async (consents: string[] = [], extra: Record<string, unknown> = {}) => {
    const number = phone();
    const created = (await owner.post('/v1/contacts').send({ firstName: `Journey${unique()}`, lastName: 'Test', email: `journey-${unique()}@journeys.example`, phone: number, whatsapp: number, brandIds: [home], language: 'en', ...extra }).expect(201)).body;
    contacts.push(created.id);
    for (const purpose of consents) await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose, status: 'given' }).expect(201);
    return created.id as string;
  };
  const enrol = async (journeyId: string, contactId: string) => (await owner.post(`/v1/journeys/${journeyId}/enrolments`).send({ contactId }).expect(201)).body.enrolmentId as string;
  const stepsOf = (enrolmentId: string) =>
    asAdmin(async (client) => (await client.query<{ node_id: string; status: string; outcome: string | null; attempts: number; due_at: Date; detail: Record<string, unknown> }>('SELECT node_id, status, outcome, attempts, due_at, detail FROM journeys.steps WHERE enrolment_id = $1 ORDER BY created_at, node_id', [enrolmentId])).rows);
  const enrolmentOf = (enrolmentId: string) => asAdmin(async (client) => (await client.query<{ status: string; version: number; exit_reason: string | null; current_node: string | null }>('SELECT status, version, exit_reason, current_node FROM journeys.enrolments WHERE id = $1', [enrolmentId])).rows[0]!);
  const messagesOf = (enrolmentId: string) => asAdmin(async (client) => (await client.query<{ channel: string; status: string; reasons: { code: string }[] }>('SELECT channel, status, reasons FROM journeys.messages WHERE enrolment_id = $1 ORDER BY created_at', [enrolmentId])).rows);
  const tagsOf = (contactId: string) => asAdmin(async (client) => (await client.query<{ tags: string[] }>('SELECT tags FROM contacts.contacts WHERE id = $1', [contactId])).rows[0]!.tags);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    engine = app.get(JourneyEngine);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin(async (client) => {
      home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      kids = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Kids'`, [LOTUS_ID])).rows[0]!.id;
      marketerId = (await client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_MARKETER])).rows[0]!.id;
      settingsBefore = (await client.query('SELECT cap_messages, cap_days, webhook_hosts FROM journeys.settings WHERE tenant_id = $1', [LOTUS_ID])).rows[0];
      financeBefore = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0]?.status ?? null;
      crmBefore = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0]?.status ?? null;
      // Events other files left behind are not this file's business.
      await client.query('UPDATE journeys.events SET processed_at = now() WHERE processed_at IS NULL');
    });
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await asAdmin(async (client) => {
      await client.query('DELETE FROM journeys.webhook_calls WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.ad_audience_members WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM journeys.messages WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.trigger_log WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.steps WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.enrolments WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.events WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM journeys.versions WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.journeys WHERE id = ANY($1::uuid[])', [journeys]);
      if (settingsBefore) await client.query('UPDATE journeys.settings SET cap_messages = $2, cap_days = $3, webhook_hosts = $4, webhook_secret_sealed = NULL, webhook_secret_last4 = NULL WHERE tenant_id = $1', [LOTUS_ID, settingsBefore.cap_messages, settingsBefore.cap_days, settingsBefore.webhook_hosts]);
      else await client.query('DELETE FROM journeys.settings WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query(`DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])`, [contacts]);
      await client.query(`DELETE FROM contacts.custom_fields WHERE tenant_id = $1 AND key LIKE 'jbday_%'`, [LOTUS_ID]);
      for (const [system, before] of [['finance', financeBefore], ['crm', crmBefore]] as const) {
        if (before) continue;
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = $2)`, [LOTUS_ID, system]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = $2`, [LOTUS_ID, system]);
      }
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
    });
    await app.close();
  });

  it('roles: Viewer reads, Marketer drafts, only activate-holders start; Agency sees its brands; other companies get 404', async () => {
    const draft = (await marketer.post('/v1/journeys').send({ brandId: home, name: 'Roles draft', definition: flow([{ id: 'tag', type: 'tag', config: { add: ['roles'] } }]) }).expect(201)).body;
    journeys.push(draft.id);
    expect(draft).toMatchObject({ status: 'draft', version: 1, steps: [{ node: { id: 'tag' } }], brand: { id: home } });
    await viewer.get(`/v1/journeys/${draft.id}`).expect(200);
    await viewer.post('/v1/journeys').send({ brandId: home, name: 'Nope' }).expect(403);
    await viewer.post(`/v1/journeys/${draft.id}/activate`).expect(403);
    await agency.post(`/v1/journeys/${draft.id}/activate`).expect(403);
    expect((await agency.post('/v1/journeys').send({ brandId: kids, name: 'Kids journey' }).expect(400)).body.error.fields).toContainEqual({ field: 'brandId', code: 'invalid_choice', message: expect.any(String) });
    const kidsJourney = (await owner.post('/v1/journeys').send({ brandId: kids, name: 'Kids only' }).expect(201)).body.id;
    journeys.push(kidsJourney);
    await agency.get(`/v1/journeys/${kidsJourney}`).expect(404);
    expect((await agency.get('/v1/journeys').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(kidsJourney);
    await desert.get(`/v1/journeys/${draft.id}`).expect(404);
    expect((await desert.get('/v1/journeys').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(draft.id);
    // The sample journey is listed for Lotus with its counts.
    expect((await viewer.get('/v1/journeys').expect(200)).body.items.find((item: { name: string }) => item.name === 'Diwali welcome')).toMatchObject({ status: 'live', counts: { total: 4 } });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at`, [draft.id])).rows);
    expect(audit).toEqual([{ action: 'create' }]);
  });

  it('checks before going live: steps, loops, approved templates of the brand, allow-listed webhooks', async () => {
    const empty = (await owner.post('/v1/journeys').send({ brandId: home, name: 'Empty' }).expect(201)).body.id;
    journeys.push(empty);
    expect((await owner.post(`/v1/journeys/${empty}/activate`).expect(400)).body.error).toMatchObject({ code: 'journey_not_ready', fields: [{ field: 'definition.nodes', code: 'journey_no_steps' }] });
    const kidsTemplate = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM content.items WHERE brand_id = $1 AND channel = 'email' LIMIT 1`, [kids])).rows[0]?.id);
    if (kidsTemplate) {
      const wrong = await owner.post('/v1/journeys').send({ brandId: home, name: 'Wrong brand', definition: flow([{ id: 'mail', type: 'send_email', config: { templateId: kidsTemplate } }]) }).expect(400);
      expect(wrong.body.error.fields).toContainEqual(expect.objectContaining({ field: 'definition.nodes.0.config.templateId', code: 'journey_template_not_approved' }));
    }
    const hook = await owner.post('/v1/journeys').send({ brandId: home, name: 'Hook', definition: flow([{ id: 'hook', type: 'webhook', config: { url: 'https://not-allowed.journeys.example/in' } }]) }).expect(400);
    expect(hook.body.error.fields).toContainEqual(expect.objectContaining({ field: 'definition.nodes.0.config.url', code: 'journey_webhook_not_allowed' }));
    const loop = await owner.post('/v1/journeys').send({ brandId: home, name: 'Loop', definition: flow([{ id: 'a', type: 'tag', config: { add: ['x'] } }, { id: 'b', type: 'tag', config: { add: ['y'] } }], {}, [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]) }).expect(400);
    expect(loop.body.error.fields).toContainEqual(expect.objectContaining({ code: 'journey_has_loop' }));
  });

  it('form submitted → welcome email → wait 2 days → branch on opened → WhatsApp offer or reminder email', async () => {
    const form = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM forms.forms WHERE tenant_id = $1 AND brand_id = $2 AND name = 'Diwali gift enquiry'`, [LOTUS_ID, home])).rows[0]!.id);
    const journey = await createLive(
      flow(
        [
          { id: 'welcome', type: 'send_email', config: { templateId: WELCOME } },
          { id: 'wait', type: 'wait', config: { mode: 'duration', amount: 2, unit: 'days' } },
          { id: 'opened', type: 'branch', config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
          { id: 'offer', type: 'send_whatsapp', config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November' } } },
          { id: 'reminder', type: 'send_email', config: { templateId: PROMO } },
        ],
        { trigger: { kind: 'form_submitted', formId: form }, entry: { reEntry: 'never' } },
        [
          { from: 'welcome', to: 'wait' },
          { from: 'wait', to: 'opened' },
          { from: 'opened', to: 'offer', branch: 'yes' },
          { from: 'opened', to: 'reminder', branch: 'no' },
        ],
      ),
    );
    const opener = await person(['email', 'whatsapp']);
    const other = await person(['email']);
    // The form's timeline event lands in the journey outbox (database trigger), once per event.
    await asAdmin(async (client) => {
      for (const contact of [opener, other]) {
        await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, channel, summary, source) VALUES ($1, $2, 'form_submitted', 'web', $3, 'form')`, [LOTUS_ID, contact, JSON.stringify({ formId: form, formName: 'Diwali gift enquiry' })]);
      }
    });
    const start = noonIst();
    expect((await tick(start)).enrolled).toBe(2);
    expect((await tick(start)).enrolled).toBe(0);
    const ids = await asAdmin(async (client) => (await client.query<{ id: string; contact_id: string }>('SELECT id, contact_id FROM journeys.enrolments WHERE journey_id = $1', [journey])).rows);
    const mine = ids.find((row) => row.contact_id === opener)!.id;
    const theirs = ids.find((row) => row.contact_id === other)!.id;
    expect(await messagesOf(mine)).toEqual([expect.objectContaining({ channel: 'email', status: 'sent' })]);
    expect((await stepsOf(mine)).map((step) => [step.node_id, step.status])).toEqual([
      ['welcome', 'done'],
      ['wait', 'pending'],
    ]);
    // The opener opens the email (an email event in the outbox); two days later the branch splits them.
    await asAdmin((client) => client.query(`INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, occurred_at) VALUES ($1, 'test', $2, 'email_opened', $3, $4)`, [LOTUS_ID, `open-${unique()}`, opener, plus(start, 60)]));
    await tick(plus(start, 2 * 24 * 60 + 5));
    expect((await stepsOf(mine)).map((step) => [step.node_id, step.status, step.outcome])).toEqual([
      ['welcome', 'done', 'sent'],
      ['wait', 'done', 'waited'],
      ['opened', 'done', 'branch_yes'],
      ['offer', 'done', 'sent'],
    ]);
    expect((await stepsOf(theirs)).map((step) => [step.node_id, step.outcome])).toEqual([
      ['welcome', 'sent'],
      ['wait', 'waited'],
      ['opened', 'branch_no'],
      ['reminder', 'sent'],
    ]);
    expect(await enrolmentOf(mine)).toMatchObject({ status: 'completed' });
    // The detail page: steps in order with counts, the trigger log and each contact's run log.
    const detail = (await viewer.get(`/v1/journeys/${journey}`).expect(200)).body;
    expect(detail.steps.map((step: { node: { id: string }; stats: { reached: number } }) => [step.node.id, step.stats.reached])).toEqual([
      ['welcome', 2],
      ['wait', 2],
      ['opened', 2],
      ['offer', 1],
      ['reminder', 1],
    ]);
    expect(detail.triggerLog).toHaveLength(2);
    expect(detail.triggerLog[0].contact.name).toMatch(/^·/); // the Viewer sees no names
    const log = (await owner.get(`/v1/journeys/${journey}/enrolments/${mine}`).expect(200)).body;
    expect(log.steps.find((step: { nodeId: string }) => step.nodeId === 'offer')).toMatchObject({ status: 'done', message: { channel: 'whatsapp', status: 'sent' } });
    // Never twice: a second form from the same contact is logged, not enrolled.
    await asAdmin((client) => client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, channel, summary, source) VALUES ($1, $2, 'form_submitted', 'web', $3, 'form')`, [LOTUS_ID, opener, JSON.stringify({ formId: form })]));
    expect((await tick(plus(start, 3 * 24 * 60))).enrolled).toBe(0);
    const outcomes = await asAdmin(async (client) => (await client.query<{ outcome: string }>('SELECT outcome FROM journeys.trigger_log WHERE journey_id = $1 AND contact_id = $2 ORDER BY at', [journey, opener])).rows.map((row) => row.outcome));
    expect(outcomes).toEqual(['enrolled', 'not_again']);
  });

  it('events are deduped by their id: the same source event twice is one outbox row', async () => {
    const contact = await person();
    await asAdmin(async (client) => {
      await client.query(`SELECT journeys.capture($1, 'test', 'same-event-1', 'page_visit', $2, NULL, '{}', now())`, [LOTUS_ID, contact]);
      await client.query(`SELECT journeys.capture($1, 'test', 'same-event-1', 'page_visit', $2, NULL, '{}', now())`, [LOTUS_ID, contact]);
      expect((await client.query(`SELECT 1 FROM journeys.events WHERE tenant_id = $1 AND source = 'test' AND source_id = 'same-event-1'`, [LOTUS_ID])).rowCount).toBe(1);
    });
  });

  it('double ticks: every step runs once, every email goes once', async () => {
    const deliver = vi.spyOn(app.get(SendsService), 'deliver');
    const journey = await createLive(flow([{ id: 'mail', type: 'send_email', config: { templateId: WELCOME } }]));
    const enrolments = [];
    for (let i = 0; i < 5; i++) enrolments.push(await enrol(journey, await person()));
    deliver.mockClear();
    const at = plus(new Date(), 1);
    await Promise.all([tick(at), tick(at), tick(at)]);
    expect(deliver).toHaveBeenCalledTimes(5);
    for (const id of enrolments) {
      expect(await messagesOf(id)).toEqual([expect.objectContaining({ status: 'sent' })]);
      expect(await stepsOf(id)).toEqual([expect.objectContaining({ status: 'done', attempts: 1 })]);
    }
    deliver.mockRestore();
  });

  it('retries a failing step with back-off, then gives up and moves on', async () => {
    const actions = app.get(JourneyActions);
    const journey = await createLive(flow([{ id: 'hook', type: 'notify', config: { userId: marketerId, note: 'Retry test' } }, { id: 'tag', type: 'tag', config: { add: ['after-retry'], rescore: false } }]));
    const contact = await person();
    const id = await enrol(journey, contact);
    const spy = vi.spyOn(actions, 'external').mockRejectedValueOnce(new Error('network down'));
    const t0 = plus(new Date(), 1);
    await tick(t0);
    expect((await stepsOf(id))[0]).toMatchObject({ status: 'pending', attempts: 1, outcome: 'step_error' });
    expect((await stepsOf(id))[0]!.due_at.getTime()).toBe(plus(t0, 1).getTime());
    await tick(t0); // not due yet
    expect((await stepsOf(id))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    await tick(plus(t0, 2));
    expect((await stepsOf(id)).map((step) => [step.node_id, step.status, step.attempts])).toEqual([
      ['hook', 'done', 2],
      ['tag', 'done', 1],
    ]);
    expect(mailer.sent.some((message) => message.to === LOTUS_MARKETER && /Retry test/.test(message.text))).toBe(true);
    // Four failures: the step fails for good and the contact moves on.
    const second = await enrol(journey, await person());
    spy.mockRejectedValue(new Error('still down'));
    let at = plus(new Date(), 1);
    for (const wait of [0, 2, 6, 31]) {
      at = plus(at, wait);
      await tick(at);
    }
    expect((await stepsOf(second)).map((step) => [step.node_id, step.status, step.attempts])).toEqual([
      ['hook', 'failed', 4],
      ['tag', 'done', 1],
    ]);
    spy.mockRestore();
  });

  it('versions: a live edit is a new version; running enrolments stay on theirs', async () => {
    const journey = await createLive(flow([{ id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'days' } }, { id: 'tag', type: 'tag', config: { add: ['version-one'], rescore: false } }]));
    const first = await person();
    const one = await enrol(journey, first);
    const t0 = plus(new Date(), 1);
    await tick(t0);
    // A Marketer cannot change a live journey; the owner can (version 2).
    await agency.put(`/v1/journeys/${journey}`).send({ name: 'x' }).expect(403);
    const edited = (await owner.put(`/v1/journeys/${journey}`).send({ definition: flow([{ id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'days' } }, { id: 'tag', type: 'tag', config: { add: ['version-two'], rescore: false } }]) }).expect(200)).body;
    expect(edited).toMatchObject({ liveVersion: 2, latestVersion: 2, versions: [{ version: 2 }, { version: 1, enrolments: 1 }] });
    const second = await person();
    const two = await enrol(journey, second);
    await tick(t0);
    await tick(plus(t0, 2 * 24 * 60));
    expect(await enrolmentOf(one)).toMatchObject({ version: 1, status: 'completed' });
    expect(await enrolmentOf(two)).toMatchObject({ version: 2, status: 'completed' });
    expect(await tagsOf(first)).toContain('version-one');
    expect(await tagsOf(second)).toContain('version-two');
    expect((await viewer.get(`/v1/journeys/${journey}?version=1`).expect(200)).body).toMatchObject({ version: 1, steps: [{ stats: { reached: 1 } }, { stats: { done: 1 } }] });
  });

  it('waits respect quiet hours: a WhatsApp after a wait that ends at night goes at 10:00 India time', async () => {
    const journey = await createLive(flow([{ id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'hours' } }, { id: 'offer', type: 'send_whatsapp', config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November' } } }]));
    const id = await enrol(journey, await person(['whatsapp']));
    const evening = noonIst();
    evening.setUTCHours(15, 0, 0, 0); // 20:30 in Kolkata; the wait ends 21:30, after the window
    await tick(evening);
    const morning = new Date(evening);
    morning.setUTCDate(morning.getUTCDate() + 1);
    morning.setUTCHours(4, 30, 0, 0); // 10:00 in Kolkata
    expect((await stepsOf(id))[0]).toMatchObject({ node_id: 'wait', status: 'pending', due_at: morning });
    await tick(plus(evening, 120));
    expect((await stepsOf(id))[0]).toMatchObject({ status: 'pending' });
    await tick(morning);
    expect((await stepsOf(id)).map((step) => [step.node_id, step.outcome])).toEqual([
      ['wait', 'waited'],
      ['offer', 'sent'],
    ]);
  });

  it('blocked sends are logged on the enrolment, not retried; the contact moves on', async () => {
    const journey = await createLive(flow([{ id: 'offer', type: 'send_whatsapp', config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November' } } }, { id: 'tag', type: 'tag', config: { add: ['after-block'], rescore: false } }]));
    const id = await enrol(journey, await person()); // no WhatsApp consent
    const at = noonIst();
    await tick(at);
    await tick(plus(at, 120));
    const steps = await stepsOf(id);
    expect(steps.map((step) => [step.node_id, step.status, step.attempts])).toEqual([
      ['offer', 'blocked', 1],
      ['tag', 'done', 1],
    ]);
    expect(await messagesOf(id)).toEqual([expect.objectContaining({ channel: 'whatsapp', status: 'blocked', reasons: expect.arrayContaining([expect.objectContaining({ code: expect.stringMatching(/consent/) })]) })]);
  });

  it('frequency cap: no more marketing messages than the company allows across journeys', async () => {
    const settings = (await owner.get('/v1/journeys/settings').expect(200)).body;
    await marketer.put('/v1/journeys/settings').send({ capMessages: 1, capDays: 7, webhookHosts: settings.webhookHosts }).expect(403);
    await owner.put('/v1/journeys/settings').send({ capMessages: 1, capDays: 7, webhookHosts: settings.webhookHosts }).expect(200);
    const first = await createLive(flow([{ id: 'promo', type: 'send_email', config: { templateId: PROMO } }]));
    const second = await createLive(flow([{ id: 'promo', type: 'send_email', config: { templateId: PROMO } }]));
    const contact = await person(['email']);
    const a = await enrol(first, contact);
    const b = await enrol(second, contact);
    await tick(plus(new Date(), 1));
    const outcomes = [(await stepsOf(a))[0]!.outcome, (await stepsOf(b))[0]!.outcome].sort();
    expect(outcomes).toEqual(['frequency_cap', 'sent']);
    await owner.put('/v1/journeys/settings').send({ capMessages: settings.capMessages, capDays: settings.capDays, webhookHosts: settings.webhookHosts }).expect(200);
  });

  it('pause keeps everyone where they are; resume continues; stop ends enrolments', async () => {
    const journey = await createLive(flow([{ id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'hours' } }, { id: 'tag', type: 'tag', config: { add: ['resumed'], rescore: false } }]));
    const contact = await person();
    const id = await enrol(journey, contact);
    const t0 = plus(new Date(), 1);
    await tick(t0);
    await viewer.post(`/v1/journeys/${journey}/pause`).expect(403);
    await agency.post(`/v1/journeys/${journey}/pause`).expect(403);
    await marketer.post(`/v1/journeys/${journey}/pause`).expect(200);
    await tick(plus(t0, 120));
    expect(await enrolmentOf(id)).toMatchObject({ status: 'active', current_node: 'wait' });
    expect((await stepsOf(id))[0]).toMatchObject({ status: 'pending' });
    await owner.post(`/v1/journeys/${journey}/enrolments`).send({ contactId: await person() }).expect(409);
    await owner.post(`/v1/journeys/${journey}/resume`).expect(200);
    await tick(plus(t0, 121));
    expect(await enrolmentOf(id)).toMatchObject({ status: 'completed' });
    expect(await tagsOf(contact)).toContain('resumed');
    const later = await enrol(journey, await person());
    const stopped = (await owner.post(`/v1/journeys/${journey}/stop`).expect(200)).body;
    expect(stopped).toMatchObject({ status: 'stopped', counts: { active: 0 } });
    expect(await enrolmentOf(later)).toMatchObject({ status: 'stopped', exit_reason: 'journey_stopped' });
    await owner.put(`/v1/journeys/${journey}`).send({ name: 'Again' }).expect(409);
    const actions = await asAdmin(async (client) => (await client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at`, [journey])).rows.map((row) => row.action));
    expect(actions).toEqual(expect.arrayContaining(['create', 'activate', 'pause', 'resume', 'stop']));
  });

  it('goals: a contact who reaches the goal leaves the journey before the next step', async () => {
    const journey = await createLive(flow([{ id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'days' } }, { id: 'promo', type: 'send_email', config: { templateId: PROMO } }], { goal: { condition: { kind: 'tag', tag: 'bought-sofa', has: true } } }));
    const contact = await person(['email']);
    const id = await enrol(journey, contact);
    const t0 = plus(new Date(), 1);
    await tick(t0);
    await asAdmin((client) => client.query(`UPDATE contacts.contacts SET tags = array_append(tags, 'bought-sofa') WHERE id = $1`, [contact]));
    await tick(plus(t0, 2 * 24 * 60));
    expect(await enrolmentOf(id)).toMatchObject({ status: 'goal_met' });
    expect(await messagesOf(id)).toEqual([]);
  });

  it('actions: fields, tags, owner, task, notification, CRM (not linked, then mock), ad audience (consent, hashed), exit', async () => {
    await owner.put('/v1/journeys/settings').send({ capMessages: 3, capDays: 7, webhookHosts: ['hooks.lotus-home.example', 'hooks.journeys.example'] }).expect(200);
    const nodes: Node[] = [
      { id: 'city', type: 'update_field', config: { field: 'city', value: 'Nagpur' } },
      { id: 'tags', type: 'tag', config: { add: ['diwali-2026'], remove: ['cold'], rescore: true } },
      { id: 'owner', type: 'assign_owner', config: { userId: marketerId } },
      { id: 'task', type: 'create_task', config: { title: 'Call about the Diwali offer', dueInDays: 1, ownerId: marketerId } },
      { id: 'notify', type: 'notify', config: { userId: marketerId, note: 'Hot Diwali lead' } },
      { id: 'crm', type: 'crm' },
      { id: 'audience', type: 'ad_audience', config: { platform: 'meta', audience: 'Diwali lookalike', action: 'add' } },
      { id: 'hook', type: 'webhook', config: { url: 'https://hooks.journeys.example/whin' } },
      { id: 'out', type: 'exit' },
    ];
    // M09 wave 2: without the company's webhook signing secret, a webhook step may be saved in a draft but cannot go live.
    await asAdmin((client) => client.query('UPDATE journeys.settings SET webhook_secret_sealed = NULL, webhook_secret_last4 = NULL WHERE tenant_id = $1', [LOTUS_ID]));
    const unsigned = (await owner.post('/v1/journeys').send({ brandId: home, name: `Unsigned ${unique()}`, definition: flow(nodes) }).expect(201)).body.id as string;
    journeys.push(unsigned);
    const refused = (await owner.post(`/v1/journeys/${unsigned}/activate`).expect(400)).body.error;
    expect(refused.fields).toContainEqual(expect.objectContaining({ field: 'definition.nodes.7.config.url', code: 'journey_webhook_secret_missing' }));
    await marketer.post('/v1/journeys/settings/webhook-secret').expect(403);
    const { secret } = (await owner.post('/v1/journeys/settings/webhook-secret').expect(200)).body;
    expect(secret).toMatch(/^jwhsec_/);
    const journey = await createLive(flow(nodes));
    const withConsent = await person(['profiling'], { tags: ['cold'] });
    const without = await person([], { tags: ['cold'] });
    const a = await enrol(journey, withConsent);
    const b = await enrol(journey, without);
    await tick(plus(new Date(), 1));
    const outcome = async (id: string) => Object.fromEntries((await stepsOf(id)).map((step) => [step.node_id, step.outcome]));
    expect(await outcome(a)).toEqual({ city: 'field_updated', tags: 'tags_changed', owner: 'owner_assigned', task: 'task_created', notify: 'notified', crm: 'crm_not_linked', audience: expect.stringMatching(/^(added|audience_added)$/), hook: 'webhook_captured', out: 'exited' });
    expect((await outcome(b)).audience).toBe('ad_audience_no_consent');
    expect(await enrolmentOf(a)).toMatchObject({ status: 'exited', exit_reason: 'exit_step' });
    const row = await asAdmin(async (client) => (await client.query<{ city: string; tags: string[]; owner_id: string | null }>('SELECT city, tags, owner_id FROM contacts.contacts WHERE id = $1', [withConsent])).rows[0]!);
    expect(row).toMatchObject({ city: 'Nagpur', owner_id: marketerId });
    expect(row.tags).toContain('diwali-2026');
    expect(row.tags).not.toContain('cold');
    const member = await asAdmin(async (client) => (await client.query<{ email_sha256: string; phone_sha256: string | null; status: string }>('SELECT email_sha256, phone_sha256, status FROM journeys.ad_audience_members WHERE contact_id = $1', [withConsent])).rows);
    const email = await asAdmin(async (client) => (await client.query<{ email: string; phone: string }>('SELECT email, phone FROM contacts.contacts WHERE id = $1', [withConsent])).rows[0]!);
    expect(member).toEqual([{ email_sha256: createHash('sha256').update(email.email.toLowerCase()).digest('hex'), phone_sha256: createHash('sha256').update(email.phone.replace(/\D/g, '')).digest('hex'), status: 'added' }]);
    const call = await asAdmin(async (client) => (await client.query<{ host: string; status: string }>('SELECT host, status FROM journeys.webhook_calls WHERE journey_id = $1', [journey])).rows);
    expect(call).toEqual([{ host: 'hooks.journeys.example', status: 'captured' }, { host: 'hooks.journeys.example', status: 'captured' }]);
    expect(mailer.sent.filter((message) => message.to === LOTUS_MARKETER && /Hot Diwali lead/.test(message.text))).toHaveLength(2);
    // M09 wave 2 (hand-test guide M09-03 step 7): the notice is an email to the team member naming the
    // journey and the contact (not an Inbox item); the task is a pipeline task for the chosen person.
    const journeyName = (await owner.get(`/v1/journeys/${journey}`).expect(200)).body.name as string;
    const contactName = await asAdmin(async (client) => (await client.query<{ display_name: string }>('SELECT display_name FROM contacts.contacts WHERE id = $1', [withConsent])).rows[0]!.display_name);
    const notice = mailer.sent.find((message) => message.to === LOTUS_MARKETER && /Hot Diwali lead/.test(message.text) && message.text.includes(contactName))!;
    expect(notice.text).toContain(journeyName);
    const tasks = await asAdmin(async (client) => (await client.query<{ kind: string; title: string; owner_id: string | null; status: string }>('SELECT kind, title, owner_id, status FROM pipeline.records WHERE contact_id = $1 AND kind = $2', [withConsent, 'task'])).rows);
    expect(tasks).toEqual([expect.objectContaining({ title: 'Call about the Diwali offer', owner_id: marketerId, status: 'open' })]);
    // The audit log names the journey's own entries (create, make live) and the journey's sends.
    const audit = await asAdmin(async (client) => (await client.query<{ action: string; record_type: string }>('SELECT action, record_type FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at, seq', [journey])).rows);
    expect(audit.map((entry) => `${entry.record_type}:${entry.action}`)).toEqual(expect.arrayContaining(['journey:create', 'journey:activate', 'journey:send']));
  });

  it('Finance purchase and CRM stage (mocks) start journeys for the contact they name', async () => {
    const purchase = await createLive(flow([{ id: 'thanks', type: 'tag', config: { add: ['customer'], rescore: false } }], { trigger: { kind: 'purchase', source: 'finance', minAmount: '1000' } }));
    const stage = await createLive(flow([{ id: 'hot', type: 'tag', config: { add: ['crm-negotiation'], rescore: false } }], { trigger: { kind: 'crm_stage_changed', stage: 'negotiation' } }));
    const contact = await person();
    // Not linked: the mock cannot send.
    if (!financeBefore) await owner.post('/v1/journeys/simulate').send({ kind: 'purchase', contactId: contact, amount: '1499.00' }).expect(409);
    if (!financeBefore) await owner.put('/v1/integrations/finance').send({ mode: 'mock', apiKey: FINANCE_KEY }).expect(200);
    if (!crmBefore) await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-good-key-5678' }).expect(200);
    await viewer.post('/v1/journeys/simulate').send({ kind: 'purchase', contactId: contact }).expect(403);
    await owner.post('/v1/journeys/simulate').send({ kind: 'purchase', contactId: contact, amount: '999.00' }).expect(200);
    await owner.post('/v1/journeys/simulate').send({ kind: 'purchase', contactId: contact, amount: '1499.00' }).expect(200);
    await owner.post('/v1/journeys/simulate').send({ kind: 'crm_stage', contactId: contact, stage: 'negotiation' }).expect(200);
    const result = await tick(plus(new Date(), 1));
    expect(result.enrolled).toBe(2);
    const tags = await tagsOf(contact);
    expect(tags).toEqual(expect.arrayContaining(['customer', 'crm-negotiation']));
    const log = (await owner.get(`/v1/journeys/${purchase}`).expect(200)).body.triggerLog;
    expect(log).toHaveLength(1); // the 999.00 invoice was under the minimum
    expect((await owner.get(`/v1/journeys/${stage}/enrolments`).expect(200)).body.items).toHaveLength(1);
  });

  it('date trigger: a birthday enrols once, on the day, after the trigger time', async () => {
    const key = `jbday_${unique()}`;
    await owner.post('/v1/contacts/custom-fields').send({ key, labels: { en: 'Birthday' }, type: 'date' }).expect(201);
    const at = noonIst(); // 12:00 in Kolkata
    const day = at.toISOString().slice(5, 10);
    const journey = await createLive(flow([{ id: 'wish', type: 'tag', config: { add: ['birthday-wished'], rescore: false } }], { trigger: { kind: 'date', field: key, time: '10:00' }, entry: { reEntry: 'after_days', days: 300 } }));
    const contact = await person();
    await asAdmin((client) => client.query(`UPDATE contacts.contacts SET custom = custom || jsonb_build_object($2::text, $3::text) WHERE id = $1`, [contact, key, `1991-${day}`]));
    const early = new Date(at);
    early.setUTCHours(3, 0, 0, 0); // 08:30 in Kolkata: before the trigger time
    expect((await tick(early)).enrolled).toBe(0);
    expect((await tick(at)).enrolled).toBe(1);
    expect((await tick(plus(at, 60))).enrolled).toBe(0);
    expect(await tagsOf(contact)).toContain('birthday-wished');
    const enrolments = (await owner.get(`/v1/journeys/${journey}/enrolments`).expect(200)).body.items;
    expect(enrolments).toEqual([expect.objectContaining({ source: 'date', status: 'completed' })]);
  });

  it('API enrolment: signed, with an Idempotency-Key; the same key twice enrols once', async () => {
    const journey = await createLive(flow([{ id: 'api', type: 'tag', config: { add: ['from-api'], rescore: false } }]));
    await agency.post(`/v1/journeys/${journey}/api-secret`).expect(403);
    const { secret } = (await owner.post(`/v1/journeys/${journey}/api-secret`).expect(200)).body;
    const stored = await asAdmin(async (client) => (await client.query<{ api_secret_sealed: string }>('SELECT api_secret_sealed FROM journeys.journeys WHERE id = $1', [journey])).rows[0]!.api_secret_sealed);
    expect(stored).not.toContain(secret);
    const contact = await person();
    const body = JSON.stringify({ contactId: contact });
    const send = (signature: string, key = 'order-1') => request(app.getHttpServer()).post(`/v1/public/journeys/${journey}/enrol`).set('Content-Type', 'application/json').set('Whinora-Signature', signature).set('Idempotency-Key', key).send(body);
    expect((await send('t=1,v1=bad')).status).toBe(401);
    expect((await send(signWebhookBody([secret], body))).body).toMatchObject({ status: 'enrolled', enrolmentId: expect.any(String) });
    expect((await send(signWebhookBody([secret], body))).body).toEqual({ status: 'repeat' });
    // A fresh signature with another key: the entry rule answers (already in). WD-107: the same signature again is a repeat whatever the key.
    expect((await send(signWebhookBody([secret], body, new Date(Date.now() + 1000)), 'order-2')).body).toMatchObject({ status: 'already_in' });
    await tick(plus(new Date(), 1));
    expect(await tagsOf(contact)).toContain('from-api');
  });

  it('test with a contact: the path and the guard verdict, without sending anything', async () => {
    const journey = await createLive(flow([
      { id: 'branch', type: 'branch', config: { condition: { kind: 'consent', purpose: 'whatsapp', given: true } } },
      { id: 'offer', type: 'send_whatsapp', config: { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November' } } },
      { id: 'mail', type: 'send_email', config: { templateId: WELCOME } },
    ], {}, [
      { from: 'branch', to: 'offer', branch: 'yes' },
      { from: 'branch', to: 'mail', branch: 'no' },
    ]));
    const contact = await person();
    const result = (await owner.post(`/v1/journeys/${journey}/test`).send({ contactId: contact }).expect(200)).body;
    expect(result).toMatchObject({ entry: 'would_enter', path: [{ nodeId: 'branch', result: 'branch_no' }, { nodeId: 'mail', result: expect.stringMatching(/^would_send/) }] });
    await viewer.post(`/v1/journeys/${journey}/test`).send({ contactId: contact }).expect(403);
    expect(await asAdmin(async (client) => (await client.query('SELECT 1 FROM journeys.enrolments WHERE journey_id = $1', [journey])).rowCount)).toBe(0);
  });
});
