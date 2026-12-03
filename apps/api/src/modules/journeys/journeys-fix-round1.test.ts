// M09 fix round 1 (system test report, docs/reviews/M09-system-test/report.md):
// MF-1  a WhatsApp / SMS message outside the promotional window waits: nothing is claimed or counted
//       by the frequency cap, the run log says it is waiting, and it goes exactly once at the opening
//       (also when the window closes between the check and the send: the row waits, then is used again).
// MF-2  "Test with a contact" uses the real send's inputs (email from-address and unsubscribe link,
//       the stored WhatsApp template, SMS DLT ids and text), moves waits and messages to the window as
//       the engine does, and reads branch facts since the contact's real entry ("depends" otherwise).
// CW-2..CW-10 as listed in the report. The engine only runs this file's journeys. Everything made is
// removed; journey settings are put back.
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SendsService } from '../email/sends.service.js';
import { permissionsOf } from '../identity/permissions.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { MessagingSendService } from '../messaging/messaging-send.service.js';
import { JourneyEngine } from './journey-engine.js';
import { JourneysService } from './journeys.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
// Fake numbers only this file uses (+91 90917 xxxxx).
const phone = () => `+9190917${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;
const WELCOME = 'c0f90000-0000-4000-8000-200000000002'; // Lotus Home, "Thanks for your enquiry (EN)", service
const PROMO = 'e3a10000-0000-4000-8000-400000000001'; // Lotus Home, "Winter sale preview email (EN)", promotional
const SMS_PROMO = 'e7a10000-0000-4000-8000-000000000041'; // Lotus Home, "Diwali sale SMS (EN)", with DLT ids
const DIWALI = 'c0fa0000-0000-4000-8000-000000000001'; // the sample "Diwali welcome" journey
const PRIYA = 'c0f80000-0000-4000-8000-200000000011';
const OFFER = { template: 'diwali_whatsapp_greeting_en', language: 'en', offer: { offer_code: 'DIWALI20', offer_end_date: '15 November', store_link: 'https://lotus-home.example/diwali' } };
// DLT allows 30 characters per value: a short store link for the SMS.
const SMS_OFFER = { offer_code: 'DIWALI20', offer_end_date: '15 November', store_link: 'https://lotus.example/d' };
const FAKE_REASONS = ['unsubscribe_link_missing', 'whatsapp_template_missing', 'registration_ids_missing'];

type Node = { id: string; type: string; config?: Record<string, unknown> };
const flow = (nodes: Node[], extra: Record<string, unknown> = {}, edges?: { from: string; to: string; branch?: string }[]) => ({
  trigger: { kind: 'manual' },
  entry: { reEntry: 'after_exit' },
  start: nodes[0]?.id ?? null,
  nodes: nodes.map((node, index) => ({ position: { x: 0, y: index * 120 }, config: {}, ...node })),
  edges: edges ?? nodes.slice(1).map((node, index) => ({ from: nodes[index]!.id, to: node.id })),
  ...extra,
});
const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000);
/** 21:30 in Kolkata (16:00 UTC) on a coming day: after India's promotional window (10:00–21:00). */
const eveningIst = (daysAhead = 1) => {
  const at = new Date();
  at.setUTCDate(at.getUTCDate() + daysAhead);
  at.setUTCHours(16, 0, 0, 0);
  return at;
};
/** 10:00 in Kolkata (04:30 UTC) the morning after an evening. */
const openingAfter = (evening: Date) => {
  const at = new Date(evening);
  at.setUTCDate(at.getUTCDate() + 1);
  at.setUTCHours(4, 30, 0, 0);
  return at;
};

describe('Journeys fix round 1 (M09 system test)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let engine: JourneyEngine;
  let sender: MessagingSendService;
  let home: string;
  let kids: string;
  let ownerId: string;
  let marketerId: string;
  const journeys: string[] = [];
  const contacts: string[] = [];
  let settingsBefore: { cap_messages: number; cap_days: number; webhook_hosts: string[]; webhook_secret_sealed: string | null; webhook_secret_last4: string | null } | undefined;

  const tick = (at: Date) => engine.runCompany(LOTUS_ID, at, { journeyIds: journeys });
  const createLive = async (definition: unknown, name = `Fix ${unique()}`) => {
    const made = await owner.post('/v1/journeys').send({ brandId: home, name, definition });
    if (made.status !== 201) throw new Error(`create failed: ${JSON.stringify(made.body)}`);
    journeys.push(made.body.id);
    await owner.post(`/v1/journeys/${made.body.id}/activate`).expect(200);
    return made.body.id as string;
  };
  const person = async (consents: string[] = [], extra: Record<string, unknown> = {}) => {
    const number = phone();
    const created = (await owner.post('/v1/contacts').send({ firstName: `Fix${unique()}`, lastName: 'Test', email: `fix-${unique()}@journeys-fix.example`, phone: number, whatsapp: number, brandIds: [home], language: 'en', ...extra }).expect(201)).body;
    contacts.push(created.id);
    for (const purpose of consents) await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose, status: 'given' }).expect(201);
    return created.id as string;
  };
  const enrol = async (journeyId: string, contactId: string) => (await owner.post(`/v1/journeys/${journeyId}/enrolments`).send({ contactId }).expect(201)).body.enrolmentId as string;
  const stepsOf = (enrolmentId: string) =>
    asAdmin(async (client) => (await client.query<{ id: string; node_id: string; status: string; outcome: string | null; due_at: Date }>('SELECT id, node_id, status, outcome, due_at FROM journeys.steps WHERE enrolment_id = $1 ORDER BY created_at, node_id', [enrolmentId])).rows);
  const messagesOf = (enrolmentId: string) => asAdmin(async (client) => (await client.query<{ channel: string; status: string; sent_at: Date | null; reasons: { code: string }[] }>('SELECT channel, status, sent_at, reasons FROM journeys.messages WHERE enrolment_id = $1 ORDER BY created_at', [enrolmentId])).rows);
  const providerSends = (contactId: string, channel: string) =>
    asAdmin(async (client) => (await client.query<{ status: string }>('SELECT status FROM messaging.messages WHERE contact_id = $1 AND channel = $2', [contactId, channel])).rows.map((row) => row.status));
  const company = () => ({ tenantId: LOTUS_ID, role: 'owner' as const, userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });
  const setCap = (cap: number) => asAdmin((client) => client.query('UPDATE journeys.settings SET cap_messages = $2, cap_days = 7 WHERE tenant_id = $1', [LOTUS_ID, cap]));

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    engine = app.get(JourneyEngine);
    sender = app.get(MessagingSendService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    await asAdmin(async (client) => {
      home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      kids = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Kids'`, [LOTUS_ID])).rows[0]!.id;
      ownerId = (await client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_OWNER])).rows[0]!.id;
      marketerId = (await client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_MARKETER])).rows[0]!.id;
      settingsBefore = (await client.query('SELECT cap_messages, cap_days, webhook_hosts, webhook_secret_sealed, webhook_secret_last4 FROM journeys.settings WHERE tenant_id = $1', [LOTUS_ID])).rows[0];
      await client.query('UPDATE journeys.events SET processed_at = now() WHERE processed_at IS NULL');
    });
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await asAdmin(async (client) => {
      await client.query('DELETE FROM journeys.step_effects WHERE step_id IN (SELECT id FROM journeys.steps WHERE journey_id = ANY($1::uuid[]))', [journeys]);
      await client.query('DELETE FROM journeys.webhook_calls WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.ad_audience_members WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM journeys.messages WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.trigger_log WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.steps WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.enrolments WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.events WHERE contact_id = ANY($1::uuid[])', [contacts]);
      for (const journey of journeys) await client.query(`DELETE FROM journeys.events WHERE source = 'api_signature' AND source_id LIKE $1`, [`${journey}:%`]);
      await client.query('DELETE FROM journeys.versions WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.journeys WHERE id = ANY($1::uuid[])', [journeys]);
      if (settingsBefore) {
        await client.query('UPDATE journeys.settings SET cap_messages = $2, cap_days = $3, webhook_hosts = $4, webhook_secret_sealed = $5, webhook_secret_last4 = $6 WHERE tenant_id = $1', [
          LOTUS_ID,
          settingsBefore.cap_messages,
          settingsBefore.cap_days,
          settingsBefore.webhook_hosts,
          settingsBefore.webhook_secret_sealed,
          settingsBefore.webhook_secret_last4,
        ]);
      } else await client.query('DELETE FROM journeys.settings WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query(`DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
    });
    await app.close();
  });

  // ------------------------------------------------------------ MF-1

  it('MF-1: a WhatsApp message outside the window waits (not sent, not counted), then goes exactly once at the opening', async () => {
    const send = vi.spyOn(sender, 'send');
    const whatsapp = await createLive(flow([{ id: 'offer', type: 'send_whatsapp', config: OFFER }]));
    const contact = await person(['whatsapp', 'email']);
    const id = await enrol(whatsapp, contact);
    const evening = eveningIst();
    const morning = openingAfter(evening);
    await tick(evening);
    // Waiting for 10:00 in Kolkata: no message claimed, nothing sent, the run log and stats say waiting.
    expect(await stepsOf(id)).toEqual([expect.objectContaining({ node_id: 'offer', status: 'pending', outcome: 'outside_window', due_at: morning })]);
    expect(await messagesOf(id)).toEqual([]);
    expect(await providerSends(contact, 'whatsapp')).toEqual([]);
    expect(send.mock.calls.filter(([, input]) => input.contactId === contact)).toHaveLength(0);
    const log = (await owner.get(`/v1/journeys/${whatsapp}/enrolments/${id}`).expect(200)).body;
    expect(log.steps).toEqual([expect.objectContaining({ nodeId: 'offer', status: 'pending', outcome: 'outside_window', message: null })]);
    const detail = (await owner.get(`/v1/journeys/${whatsapp}`).expect(200)).body;
    expect(detail.steps[0].stats).toMatchObject({ waiting: 1, done: 0 });
    // Not counted by the frequency cap: with a cap of 1, a marketing email to the same contact still goes.
    await setCap(1);
    const email = await createLive(flow([{ id: 'promo', type: 'send_email', config: { templateId: PROMO } }]));
    const mail = await enrol(email, contact);
    await tick(plus(evening, 1));
    expect(await messagesOf(mail)).toEqual([expect.objectContaining({ channel: 'email', status: 'sent' })]);
    await setCap(5);
    // At the opening: sent once; a second run sends nothing more.
    await tick(morning);
    await tick(plus(morning, 1));
    expect(await stepsOf(id)).toEqual([expect.objectContaining({ status: 'done', outcome: 'sent' })]);
    expect(await messagesOf(id)).toEqual([expect.objectContaining({ channel: 'whatsapp', status: 'sent', sent_at: morning })]);
    expect(await providerSends(contact, 'whatsapp')).toEqual(['sent']);
    expect(send.mock.calls.filter(([, input]) => input.contactId === contact)).toHaveLength(1);
    send.mockRestore();
  });

  it('MF-1: an SMS outside the window waits too, and goes once at the opening', async () => {
    const journey = await createLive(flow([{ id: 'sms', type: 'send_sms', config: { templateId: SMS_PROMO, offer: SMS_OFFER } }]));
    const contact = await person(['sms']);
    const id = await enrol(journey, contact);
    const evening = eveningIst(2);
    await tick(evening);
    expect(await stepsOf(id)).toEqual([expect.objectContaining({ status: 'pending', outcome: 'outside_window' })]);
    expect(await messagesOf(id)).toEqual([]);
    expect(await providerSends(contact, 'sms')).toEqual([]);
    const morning = (await stepsOf(id))[0]!.due_at;
    await tick(morning);
    await tick(plus(morning, 1));
    expect(await stepsOf(id)).toEqual([expect.objectContaining({ status: 'done', outcome: 'sent' })]);
    expect(await messagesOf(id)).toEqual([expect.objectContaining({ channel: 'sms', status: 'sent' })]);
    expect(await providerSends(contact, 'sms')).toEqual(['sent']);
  });

  it('MF-1: when the window closes between the check and the send, the row waits (not counted) and is used again at the opening', async () => {
    const journey = await createLive(flow([{ id: 'offer', type: 'send_whatsapp', config: OFFER }]));
    const contact = await person(['whatsapp']);
    const id = await enrol(journey, contact);
    const evening = eveningIst(3);
    // The pre-check says "open" (the window's edge); the send itself then finds it closed.
    const check = vi.spyOn(sender, 'check').mockImplementationOnce(async () => ({ compliance: { decision: 'allow', reasons: [] } as never, deferUntil: null }));
    await tick(evening);
    check.mockRestore();
    expect(await stepsOf(id)).toEqual([expect.objectContaining({ status: 'pending', outcome: 'outside_window' })]);
    expect(await messagesOf(id)).toEqual([expect.objectContaining({ status: 'waiting', sent_at: null })]);
    const counted = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM journeys.messages WHERE contact_id = $1 AND marketing AND status IN ('sending', 'sent', 'interrupted')`, [contact])).rows[0]!.n);
    expect(counted).toBe(0);
    expect(await providerSends(contact, 'whatsapp')).toEqual([]);
    await tick(openingAfter(evening));
    expect(await messagesOf(id)).toEqual([expect.objectContaining({ status: 'sent' })]);
    expect(await providerSends(contact, 'whatsapp')).toEqual(['sent']);
  });

  // ------------------------------------------------------------ MF-2

  it('MF-2: the sample Diwali journey with Priya Shah: the yes way (she opened the email) and the WhatsApp offer would be sent', async () => {
    const result = (await owner.post(`/v1/journeys/${DIWALI}/test`).send({ contactId: PRIYA }).expect(200)).body;
    expect(result.factsSince).toEqual(expect.any(String));
    const byNode = Object.fromEntries(result.path.map((step: { nodeId: string }) => [step.nodeId, step]));
    expect(byNode.opened).toMatchObject({ result: 'branch_yes' });
    expect(byNode.offer.result).toMatch(/^would_send/);
    expect(byNode.welcome.result).toMatch(/^would_send/);
    for (const step of result.path as { reasons: { code: string }[] }[]) for (const reason of step.reasons) expect(FAKE_REASONS).not.toContain(reason.code.replace(/^compliance:/, ''));
  });

  it('MF-2: every channel is checked with the real inputs (from-address and unsubscribe link, stored template, DLT ids)', async () => {
    const journey = await createLive(
      flow([
        { id: 'mail', type: 'send_email', config: { templateId: PROMO } },
        { id: 'offer', type: 'send_whatsapp', config: OFFER },
        { id: 'sms', type: 'send_sms', config: { templateId: SMS_PROMO, offer: SMS_OFFER } },
      ]),
    );
    const contact = await person(['email', 'whatsapp', 'sms']);
    const result = (await owner.post(`/v1/journeys/${journey}/test`).send({ contactId: contact }).expect(200)).body;
    expect(result.path.map((step: { nodeId: string }) => step.nodeId)).toEqual(['mail', 'offer', 'sms']);
    for (const step of result.path as { reasons: { code: string }[] }[]) for (const reason of step.reasons) expect(FAKE_REASONS).not.toContain(reason.code.replace(/^compliance:/, ''));
    expect(result.path[0].result).toMatch(/^would_send/);
    expect(result.path[1].result).toMatch(/^would_send/);
    expect(result.path[2].result).toMatch(/^would_send/);
    // Without consent the real reason shows, and only that.
    const none = await person();
    const blocked = (await owner.post(`/v1/journeys/${journey}/test`).send({ contactId: none }).expect(200)).body;
    expect(blocked.path[0]).toMatchObject({ result: 'would_be_blocked' });
    expect(blocked.path[0].reasons.map((reason: { code: string }) => reason.code.replace(/^compliance:/, ''))).toEqual(expect.arrayContaining([expect.stringMatching(/consent/)]));
    expect(blocked.path[0].reasons.every((reason: { message: string }) => reason.message.length > 0)).toBe(true);
    expect(await asAdmin(async (client) => (await client.query('SELECT 1 FROM journeys.messages WHERE journey_id = $1', [journey])).rowCount)).toBe(0);
  });

  it('MF-2: waits and messages move to the window as the engine moves them', async () => {
    const definition = flow([
      { id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'hours' } },
      { id: 'offer', type: 'send_whatsapp', config: OFFER },
    ]);
    const journey = await createLive(definition);
    const contact = await person(['whatsapp']);
    const evening = eveningIst(4);
    evening.setUTCHours(15, 0, 0, 0); // 20:30 in Kolkata; the wait ends 21:30, after the window
    const morning = openingAfter(evening);
    const test = await app.get(JourneysService).test(company(), journey, { contactId: contact }, 'en', evening);
    expect(test.path[0]).toMatchObject({ nodeId: 'wait', result: 'would_wait', at: morning.toISOString(), movedToWindow: true });
    expect(test.path[1]).toMatchObject({ nodeId: 'offer', at: morning.toISOString(), result: expect.stringMatching(/^would_send/) });
    // The engine, at the same time, waits until the same moment.
    const id = await enrol(journey, contact);
    await tick(evening);
    expect((await stepsOf(id))[0]).toMatchObject({ node_id: 'wait', status: 'pending', due_at: morning });
    // A message step with no wait before it, tested at night: moved to the opening, then checked.
    const direct = await createLive(flow([{ id: 'offer', type: 'send_whatsapp', config: OFFER }]));
    const night = await app.get(JourneysService).test(company(), direct, { contactId: contact }, 'en', plus(evening, 60));
    expect(night.path[0]).toMatchObject({ movedToWindow: true, at: morning.toISOString(), result: expect.stringMatching(/^would_send/) });
  });

  it('MF-2: event branches read facts since the real entry; a contact not yet in the journey "depends on what they do"', async () => {
    const journey = await createLive(
      flow([
        { id: 'opened', type: 'branch', config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
        { id: 'yes', type: 'tag', config: { add: ['opened-yes'], rescore: false } },
        { id: 'no', type: 'tag', config: { add: ['opened-no'], rescore: false } },
      ], {}, [
        { from: 'opened', to: 'yes', branch: 'yes' },
        { from: 'opened', to: 'no', branch: 'no' },
      ]),
    );
    const fresh = await person();
    const never = (await owner.post(`/v1/journeys/${journey}/test`).send({ contactId: fresh }).expect(200)).body;
    expect(never).toMatchObject({ factsSince: null, path: [{ nodeId: 'opened', result: 'branch_depends', ifNothing: 'no' }, { nodeId: 'no' }] });
    // In the journey: an open of this brand's email since entry counts.
    const inside = await person();
    await enrol(journey, inside);
    await asAdmin((client) => client.query(`INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, occurred_at, brand_id, processed_at) VALUES ($1, 'test', $2, 'email_opened', $3, now() + interval '1 second', $4, now())`, [LOTUS_ID, `fix-open-${unique()}`, inside, home]));
    const yes = (await owner.post(`/v1/journeys/${journey}/test`).send({ contactId: inside }).expect(200)).body;
    expect(yes).toMatchObject({ factsSince: expect.any(String), path: [{ nodeId: 'opened', result: 'branch_yes' }, { nodeId: 'yes' }] });
  });

  // ------------------------------------------------------------ CAN-WAIT

  it('CW-2: a message over the frequency cap is blocked (frequency_cap), not skipped', async () => {
    await setCap(1);
    const first = await createLive(flow([{ id: 'promo', type: 'send_email', config: { templateId: PROMO } }]));
    const second = await createLive(flow([{ id: 'promo', type: 'send_email', config: { templateId: PROMO } }]));
    const contact = await person(['email']);
    const a = await enrol(first, contact);
    await tick(plus(new Date(), 1));
    const b = await enrol(second, contact);
    await tick(plus(new Date(), 2));
    expect(await stepsOf(a)).toEqual([expect.objectContaining({ status: 'done', outcome: 'sent' })]);
    expect(await stepsOf(b)).toEqual([expect.objectContaining({ status: 'blocked', outcome: 'frequency_cap' })]);
    expect(await messagesOf(b)).toEqual([expect.objectContaining({ status: 'blocked', reasons: [{ code: 'frequency_cap' }] })]);
    expect((await owner.get(`/v1/journeys/${second}`).expect(200)).body.steps[0].stats).toMatchObject({ blocked: 1, skipped: 0 });
    await setCap(5);
  });

  it('CW-3: a notify step cut off while acting is not repeated; a cut-off send closes its message row as interrupted', async () => {
    const note = `Crash note ${unique()}`;
    const journey = await createLive(flow([{ id: 'notify', type: 'notify', config: { userId: marketerId, note } }, { id: 'tag', type: 'tag', config: { add: ['after-crash'], rescore: false } }]));
    const contact = await person();
    const id = await enrol(journey, contact);
    const [step] = await stepsOf(id);
    const t0 = plus(new Date(), 1);
    // The process stopped 11 minutes ago while the notice was being sent.
    await asAdmin(async (client) => {
      await client.query(`UPDATE journeys.steps SET status = 'running', attempts = 1, claimed_at = $2 WHERE id = $1`, [step!.id, plus(t0, -11)]);
      await client.query(`INSERT INTO journeys.step_effects (tenant_id, step_id, kind, status) VALUES ($1, $2, 'notify', 'started')`, [LOTUS_ID, step!.id]);
    });
    await tick(t0);
    expect((await stepsOf(id)).map((row) => [row.node_id, row.status, row.outcome])).toEqual([
      ['notify', 'failed', 'interrupted'],
      ['tag', 'done', 'tags_changed'],
    ]);
    expect(mailer.sent.some((message) => message.text.includes(note))).toBe(false);
    // A normal run acts once and records it.
    const other = await enrol(journey, await person());
    await tick(plus(t0, 1));
    const done = await asAdmin(async (client) => (await client.query<{ status: string }>('SELECT e.status FROM journeys.step_effects e JOIN journeys.steps s ON s.id = e.step_id WHERE s.enrolment_id = $1', [other])).rows);
    expect(done).toEqual([{ status: 'done' }]);
    expect(mailer.sent.filter((message) => message.text.includes(note))).toHaveLength(1);
    // A send cut off with its row "sending": the row is closed as interrupted, never sent again.
    const mail = await createLive(flow([{ id: 'mail', type: 'send_email', config: { templateId: WELCOME } }]));
    const sent = await enrol(mail, await person());
    const [mailStep] = await stepsOf(sent);
    await asAdmin(async (client) => {
      await client.query(`UPDATE journeys.steps SET status = 'running', attempts = 1, claimed_at = $2 WHERE id = $1`, [mailStep!.id, plus(t0, -11)]);
      await client.query(`INSERT INTO journeys.messages (tenant_id, journey_id, enrolment_id, step_id, contact_id, channel, category, marketing, status) SELECT $1, $2, $3, $4, contact_id, 'email', 'service', false, 'sending' FROM journeys.enrolments WHERE id = $3`, [LOTUS_ID, mail, sent, mailStep!.id]);
    });
    await tick(t0);
    expect(await stepsOf(sent)).toEqual([expect.objectContaining({ status: 'failed', outcome: 'interrupted' })]);
    expect(await messagesOf(sent)).toEqual([expect.objectContaining({ status: 'interrupted' })]);
  });

  it('CW-4: API enrolment: a replayed request with a fresh Idempotency-Key is a repeat (the signature was used)', async () => {
    const journey = await createLive(flow([{ id: 'api', type: 'tag', config: { add: ['from-api'], rescore: false } }]));
    const { secret } = (await owner.post(`/v1/journeys/${journey}/api-secret`).expect(200)).body;
    const contact = await person();
    const body = JSON.stringify({ contactId: contact });
    const signature = signWebhookBody([secret], body);
    const send = (key: string, signed = signature) => request(app.getHttpServer()).post(`/v1/public/journeys/${journey}/enrol`).set('Content-Type', 'application/json').set('Whinora-Signature', signed).set('Idempotency-Key', key).send(body);
    expect((await send('first')).body).toMatchObject({ status: 'enrolled' });
    await tick(plus(new Date(), 1)); // finished: re-entry "after exit" would let them in again
    expect((await send('replay-1')).body).toEqual({ status: 'repeat' });
    expect((await send('replay-2')).body).toEqual({ status: 'repeat' });
    expect((await owner.get(`/v1/journeys/${journey}/enrolments`).expect(200)).body.items).toHaveLength(1);
    // A fresh signature (the sender's own new request) still enrols.
    expect((await send('second', signWebhookBody([secret], body, new Date(Date.now() + 2000)))).body).toMatchObject({ status: 'enrolled' });
  });

  it('CW-5: the webhook allow-list refuses IP addresses', async () => {
    const settings = (await owner.get('/v1/journeys/settings').expect(200)).body;
    for (const host of ['127.0.0.1', '169.254.169.254', '127.0.0.1:4000', '10.0.0.8:443', '0x7f.0.0.1']) {
      const refused = await owner.put('/v1/journeys/settings').send({ capMessages: settings.capMessages, capDays: settings.capDays, webhookHosts: [host] }).expect(400);
      expect(refused.body.error.fields).toContainEqual(expect.objectContaining({ field: 'webhookHosts.0', code: 'field_invalid' }));
    }
    await owner.put('/v1/journeys/settings').send({ capMessages: settings.capMessages, capDays: settings.capDays, webhookHosts: [...settings.webhookHosts, 'hooks.fix-round.example:8443'] }).expect(200);
    await owner.put('/v1/journeys/settings').send({ capMessages: settings.capMessages, capDays: settings.capDays, webhookHosts: settings.webhookHosts }).expect(200);
  });

  it('CW-6: a loop is refused on save even where no path reaches it', async () => {
    const definition = flow([{ id: 'a', type: 'tag', config: { add: ['a'] } }, { id: 'b', type: 'tag', config: { add: ['b'] } }, { id: 'c', type: 'tag', config: { add: ['c'] } }], {}, [
      { from: 'b', to: 'c' },
      { from: 'c', to: 'b' },
    ]);
    const refused = await owner.post('/v1/journeys').send({ brandId: home, name: 'Hidden loop', definition }).expect(400);
    expect(refused.body.error.fields).toContainEqual(expect.objectContaining({ code: 'journey_has_loop' }));
  });

  it('CW-7: the journey email greets a contact without a first name by the first word of their name', async () => {
    const deliver = vi.spyOn(app.get(SendsService), 'deliver');
    const journey = await createLive(flow([{ id: 'mail', type: 'send_email', config: { templateId: WELCOME } }]));
    const contact = await person();
    await asAdmin((client) => client.query(`UPDATE contacts.contacts SET first_name = NULL, last_name = NULL, display_name = 'Meera Iyer' WHERE id = $1`, [contact]));
    await enrol(journey, contact);
    await tick(plus(new Date(), 1));
    const call = deliver.mock.calls.find(([, message]) => message.to.name === 'Meera Iyer');
    expect(call?.[1].subject).toBe('Thanks for your enquiry, Meera');
    expect(call?.[1].text).toContain('Hi Meera,');
    deliver.mockRestore();
  });

  it("CW-8: branches count only this brand's events (an email of another brand opened does not count)", async () => {
    const journey = await createLive(
      flow([
        { id: 'wait', type: 'wait', config: { mode: 'duration', amount: 1, unit: 'hours', quietHours: false } },
        { id: 'opened', type: 'branch', config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
        { id: 'yes', type: 'tag', config: { add: ['brand-yes'], rescore: false } },
      ], {}, [
        { from: 'wait', to: 'opened' },
        { from: 'opened', to: 'yes', branch: 'yes' },
      ]),
    );
    const other = await person();
    const own = await person();
    const a = await enrol(journey, other);
    const b = await enrol(journey, own);
    const t0 = plus(new Date(), 1);
    await tick(t0);
    await asAdmin(async (client) => {
      await client.query(`INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, occurred_at, brand_id, processed_at) VALUES ($1, 'test', $2, 'email_opened', $3, $4, $5, $4)`, [LOTUS_ID, `kids-open-${unique()}`, other, plus(t0, 5), kids]);
      await client.query(`INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, occurred_at, brand_id, processed_at) VALUES ($1, 'test', $2, 'email_opened', $3, $4, $5, $4)`, [LOTUS_ID, `home-open-${unique()}`, own, plus(t0, 5), home]);
    });
    await tick(plus(t0, 61));
    expect((await stepsOf(a)).find((step) => step.node_id === 'opened')).toMatchObject({ outcome: 'branch_no' });
    expect((await stepsOf(b)).find((step) => step.node_id === 'opened')).toMatchObject({ outcome: 'branch_yes' });
    // The outbox writes the brand: a WhatsApp reply on this brand's number carries it.
    const brandOf = await asAdmin(async (client) => {
      await client.query(`SELECT journeys.capture($1, 'test', $2, 'whatsapp_replied', $3, NULL, $4, now())`, [LOTUS_ID, `fix-reply-${unique()}`, own, JSON.stringify({ brandId: home })]);
      return (await client.query<{ brand_id: string }>(`SELECT brand_id FROM journeys.events WHERE contact_id = $1 AND type = 'whatsapp_replied'`, [own])).rows[0]?.brand_id;
    });
    expect(brandOf).toBe(home);
  });

  it('CW-9: the ad audience phone hash is digits only; withdrawing profiling consent takes the contact out', async () => {
    const journey = await createLive(flow([{ id: 'audience', type: 'ad_audience', config: { platform: 'meta', audience: 'Fix lookalike', action: 'add' } }]));
    const contact = await person(['profiling']);
    await enrol(journey, contact);
    await tick(plus(new Date(), 1));
    const number = await asAdmin(async (client) => (await client.query<{ phone: string }>('SELECT phone FROM contacts.contacts WHERE id = $1', [contact])).rows[0]!.phone);
    const member = async () => (await asAdmin(async (client) => (await client.query<{ phone_sha256: string | null; status: string }>('SELECT phone_sha256, status FROM journeys.ad_audience_members WHERE contact_id = $1', [contact])).rows))[0];
    expect(await member()).toEqual({ phone_sha256: createHash('sha256').update(number.slice(1)).digest('hex'), status: 'added' });
    expect(number.startsWith('+')).toBe(true);
    await owner.post(`/v1/contacts/${contact}/consent`).send({ purpose: 'profiling', status: 'withdrawn' }).expect(201);
    expect(await member()).toEqual({ phone_sha256: null, status: 'removed' });
  });

  it("CW-10: the sample journey's step outcomes use the engine's codes", async () => {
    const detail = (await owner.get(`/v1/journeys/${DIWALI}`).expect(200)).body;
    const outcomes = detail.steps.flatMap((step: { stats: { outcomes: { outcome: string }[] } }) => step.stats.outcomes.map((item) => item.outcome));
    expect(outcomes).toEqual(expect.arrayContaining(['branch_yes', 'branch_no', 'compliance:consent_missing']));
    for (const code of ['yes', 'no', 'consent_missing']) expect(outcomes).not.toContain(code);
  });
});
