// M14-02, M14-04 through the API: the seeded Diwali tickets, promo code, orders and revenue (and who
// may see the money); making ticket types and promo codes; a paid registration held while the
// person pays on the mock gateway's hosted page, confirmed only by the signed webhook (a replay
// changes nothing, a bad or old signature is refused); the confirmation and receipt emails with the
// PDF, and the receipt download; a failed payment keeping the seat; the same request twice
// (idempotency key); a hold that runs out releasing the seat to the waitlist; promo codes at
// registration; refunds (partial keeps the ticket, full cancels it and moves the waitlist up;
// events:manage only); the mock refused in production; WHIN-Finance linked (payment link, invoice,
// credit note). Follow-ups: attendance marked by the team, no-shows after the end, the thank-you /
// missed-you emails through the Compliance guard (WD-198), the timeline, journeys (attended
// trigger for one event) and scores.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { APP_CONFIG } from '../../config.module.js';
import { type AppConfig, loadConfig } from '../../config.js';
import type { CapturedEmail, DefaultEmailDelivery } from '../email/delivery.js';
import { EMAIL_DELIVERY } from '../email/delivery.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { JourneyEngine } from '../journeys/journey-engine.js';
import { startToken } from '../leads/form-spam.js';
import { readManageToken } from './event-rules.js';
import { FollowUpsService } from './followups.service.js';
import { mockGatewaySecret } from './payment-rules.js';
import { PaymentsService } from './payments.service.js';

const SEED = { diwali: 'e7e00000-0000-4000-8000-110000000001', pastWebinar: 'e7e00000-0000-4000-8000-110000000004', thankYouJourney: 'e7e00000-0000-4000-8000-170000000004' };
const unique = () => Math.random().toString(36).slice(2, 8);
const SECRET = loadConfig().authSecret;
const FINANCE_KEY = 'whk_test_ab12cd34_SecretPartNeverShown_WXYZ';
const localIn = (date: Date) => new Date(date.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
const localAe = (date: Date) => new Date(date.getTime() + 4 * 3_600_000).toISOString().slice(0, 16);
/** The next 12:00 in Kolkata (06:30 UTC) at least an hour from now: inside the promotional window. */
const noonIst = () => {
  const at = new Date();
  at.setUTCHours(6, 30, 0, 0);
  while (at.getTime() < Date.now() + 3_600_000) at.setUTCDate(at.getUTCDate() + 1);
  return at;
};

describe('Tickets, payments and follow-ups (M14-02, M14-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let payments: PaymentsService;
  let followUps: FollowUpsService;
  let owner: request.Agent;
  let marketer: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let pub: request.Agent;
  let lotusHome: string;
  let desertBloom: string;
  let lotusFinance: string | null = null;
  let desertFinance: string | null = null;
  let desertMockSeq = '0';
  const tag = unique();
  const journeys: string[] = [];

  const emailsTo = (address: string): CapturedEmail[] => delivery.captured.filter((email) => email.envelope.to.includes(address));
  const textOf = (email: CapturedEmail) => String(email.message.text ?? '');

  async function makeEvent(agent: request.Agent, values: Record<string, unknown>) {
    const start = new Date(Date.now() + 5 * 86_400_000);
    const ae = agent === desert;
    const body = {
      brandId: ae ? desertBloom : lotusHome,
      name: `Paid evening ${tag} ${unique()}`,
      type: 'in_person',
      title: ae ? { ar: 'أمسية مدفوعة', en: 'Paid evening' } : { en: 'Paid evening', hi: 'सशुल्क शाम' },
      languages: ae ? ['ar', 'en'] : ['en', 'hi'],
      ...(ae ? { defaultLanguage: 'ar' } : {}),
      startsLocal: (ae ? localAe : localIn)(start),
      endsLocal: (ae ? localAe : localIn)(new Date(start.getTime() + 2 * 3_600_000)),
      venueAddress: ae ? 'Al Wasl Road, Dubai' : '14 Hill Road, Mumbai',
      consents: ['email'],
      ...values,
    };
    const made = await agent.post('/v1/events').send(body);
    if (made.status !== 201) throw new Error(`event not made: ${JSON.stringify(made.body)}`);
    return (await agent.post(`/v1/events/${made.body.id}/publish`).expect(200)).body as { id: string; publicKey: string };
  }

  function register(key: string, answers: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    return pub.post(`/v1/public/events/${key}/register`).send({ token: startToken(SECRET, key, new Date(Date.now() - 10_000)), language: 'en', answers, consents: ['email'], ...extra });
  }

  const tokenOf = (url: string, path: string) => url.split(path)[1]!;
  const registrationOf = (token: string) => readManageToken(SECRET, token)!.registrationId;
  const regRow = (id: string) => asAdmin(async (client) => (await client.query<{ status: string; hold_expires_at: Date | null; cancelled_by: string | null; contact_id: string | null }>(`SELECT status, hold_expires_at, cancelled_by, contact_id FROM events.registrations WHERE id = $1`, [id])).rows[0]!);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    delivery = app.get(EMAIL_DELIVERY);
    payments = app.get(PaymentsService);
    followUps = app.get(FollowUpsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    pub = request.agent(app.getHttpServer());
    pub.set('Origin', ORIGIN);
    lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
    desertBloom = (await desert.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Desert Bloom').id;
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:event-%' OR key LIKE 'v1:mock-%'`);
      lotusFinance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0]?.status ?? null;
      desertFinance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID])).rows[0]?.status ?? null;
      desertMockSeq = (await client.query<{ seq: string }>(`SELECT coalesce(max(seq), 0)::text AS seq FROM integrations.mock_records`)).rows[0]!.seq;
      // Standalone for Lotus: the built-in gateway (its mock).
      await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      if (lotusFinance) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID, lotusFinance]);
      if (journeys.length) {
        await client.query(`UPDATE journeys.journeys SET status = 'archived' WHERE id = ANY($1::uuid[])`, [journeys]).catch(() => undefined);
      }
      if (!desertFinance) {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance')`, [DESERT_BLOOM_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]);
      } else {
        await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID, desertFinance]);
      }
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND seq > $2`, [DESERT_BLOOM_ID, desertMockSeq]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M14-02

  it('the seeded Diwali tickets, promo code and orders; money only with budget:view; refunds need events:manage', async () => {
    const tickets = (await owner.get(`/v1/events/${SEED.diwali}/tickets`).expect(200)).body;
    expect(tickets).toMatchObject({ currency: 'INR', tax: { label: 'GST', rate: '18' }, provider: 'mock_gateway', providerReady: true });
    expect(tickets.ticketTypes).toEqual([
      expect.objectContaining({ kind: 'paid', price: '1499.00', capacity: 10, sold: 6, state: 'on_sale', name: expect.objectContaining({ en: 'VIP preview' }) }),
      expect.objectContaining({ kind: 'free', price: '0.00', capacity: null, sold: 24, name: expect.objectContaining({ en: 'Showroom entry' }) }),
    ]);
    expect(tickets.promoCodes).toEqual([expect.objectContaining({ code: 'DIWALI10', kind: 'percent', value: '10', uses: 2, maxUses: 20 })]);
    const orders = (await owner.get(`/v1/events/${SEED.diwali}/orders`).expect(200)).body;
    expect(orders.items).toHaveLength(7);
    expect(orders.revenue).toEqual([{ currency: 'INR', paid: '10193.20', refunded: '1499.00', net: '8694.20' }]);
    const refunded = orders.items.find((item: { status: string }) => item.status === 'refunded');
    expect(refunded).toMatchObject({ refunded: '1499.00', registrationStatus: 'cancelled', refunds: [expect.objectContaining({ amount: '1499.00', ticketCancelled: true })] });
    expect(orders.items.filter((item: { promoCode: string | null }) => item.promoCode === 'DIWALI10').map((item: { total: string }) => item.total)).toEqual(['1349.10', '1349.10']);
    // Agency: buyers (contacts:view) but no money totals (no budget:view); Viewer: no buyers at all.
    expect((await agency.get(`/v1/events/${SEED.diwali}/orders`).expect(200)).body.revenue).toBeNull();
    await viewer.get(`/v1/events/${SEED.diwali}/orders`).expect(403);
    expect((await viewer.get(`/v1/events/${SEED.diwali}/tickets`).expect(200)).body.can).toMatchObject({ edit: false, refund: false });
    // Refunds: events:manage (owner, manager), not the marketer.
    const paid = orders.items.find((item: { status: string }) => item.status === 'paid');
    await marketer.post(`/v1/events/${SEED.diwali}/orders/${paid.id}/refund`).send({ reason: 'test' }).expect(403);
    await desert.get(`/v1/events/${SEED.diwali}/orders`).expect(404);
    // The registrant list shows each ticket.
    const list = (await marketer.get(`/v1/events/${SEED.diwali}/registrations`).expect(200)).body.items;
    expect(list.filter((item: { ticket: string | null }) => item.ticket === 'VIP preview')).toHaveLength(7);
    expect(list.filter((item: { orderStatus: string | null }) => item.orderStatus === 'paid')).toHaveLength(6);
  });

  it('ticket types and promo codes: checks, capacity inside the event’s, a sold type’s price locked, audit', async () => {
    const event = await makeEvent(marketer, { capacity: 5 });
    const over = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'VIP' }, kind: 'paid', price: '500', capacity: 6 }).expect(400)).body.error.fields;
    expect(over).toEqual([expect.objectContaining({ field: 'capacity', code: 'event_ticket_capacity_over' })]);
    const bad = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { hi: 'वीआईपी' }, kind: 'paid', price: '-1' }).expect(400)).body.error.fields.map((field: { code: string }) => field.code);
    expect(bad).toEqual(['field_required', 'event_ticket_price_invalid']);
    await viewer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'VIP' }, kind: 'free' }).expect(403);
    const saved = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'VIP' }, kind: 'paid', price: '999.5', capacity: 2 }).expect(201)).body;
    const vip = saved.ticketTypes[0];
    expect(vip).toMatchObject({ price: '999.50', currency: 'INR', state: 'on_sale', sold: 0 });
    await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Entry' }, kind: 'free' }).expect(201);
    const code = (await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'early50', kind: 'fixed', value: '50', ticketTypeIds: [vip.id] }).expect(201)).body.promoCodes[0];
    expect(code).toMatchObject({ code: 'EARLY50', kind: 'fixed', value: '50.00', uses: 0 });
    expect((await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'EARLY50', kind: 'percent', value: 5 }).expect(400)).body.error.fields[0]).toMatchObject({ code: 'event_promo_code_taken' });
    // Someone buys it: the price and kind are kept from then on.
    await register(event.publicKey, { first_name: 'Lock', email: `lock.${tag}@example.test` }, { ticketTypeId: vip.id }).expect(201);
    expect((await marketer.put(`/v1/events/${event.id}/ticket-types/${vip.id}`).send({ name: { en: 'VIP' }, kind: 'paid', price: '1200', capacity: 2 }).expect(400)).body.error.fields[0]).toMatchObject({ code: 'event_ticket_price_locked' });
    await marketer.put(`/v1/events/${event.id}/ticket-types/${vip.id}`).send({ name: { en: 'VIP lounge' }, kind: 'paid', price: '999.50', capacity: 2 }).expect(200);
    const audit = await asAdmin(async (client) => (await client.query<{ action: string; record_type: string }>(`SELECT action, record_type FROM audit.entries WHERE record_label = (SELECT name FROM events.events WHERE id = $1) AND record_type IN ('event_ticket_type', 'event_promo_code', 'event_order') ORDER BY occurred_at`, [event.id])).rows);
    expect(audit.map((row) => `${row.record_type}:${row.action}`)).toEqual(expect.arrayContaining(['event_ticket_type:create', 'event_promo_code:create', 'event_order:create', 'event_ticket_type:update']));
  });

  it('a paid ticket: the seat is held, the mock gateway’s page, confirmed only by the signed webhook, the receipt email and PDF', async () => {
    const event = await makeEvent(marketer, { capacity: 3 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'VIP', hi: 'वीआईपी' }, kind: 'paid', price: '1499' }).expect(201)).body.ticketTypes;
    // The public page offers the types (and says a code can be typed).
    const page = (await pub.get(`/v1/public/events/${event.publicKey}`).expect(200)).body;
    expect(page.ticketTypes).toEqual([expect.objectContaining({ name: 'VIP', kind: 'paid', price: '1499.00', currency: 'INR', state: 'on_sale' })]);
    expect(page.hasPromo).toBe(false);
    // A ticket must be chosen.
    expect((await register(event.publicKey, { first_name: 'Nina', email: `nina.${tag}@example.test` }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'ticketTypeId', code: 'field_required' })]);
    const email = `paid.${tag}@example.test`;
    const idempotencyKey = `key-${randomUUID()}`;
    const answer = (await register(event.publicKey, { first_name: 'Asha', last_name: 'Rao', email }, { ticketTypeId: types[0].id, idempotencyKey }).expect(201)).body;
    expect(answer.status).toBe('pending_payment');
    expect(answer.checkoutUrl).toContain('/pay/mock/');
    // The same request again (a double click): the same answer, nothing new.
    const again = (await register(event.publicKey, { first_name: 'Asha', last_name: 'Rao', email }, { ticketTypeId: types[0].id, idempotencyKey }).expect(201)).body;
    expect(again).toEqual(answer);
    const registrationId = registrationOf(answer.token);
    const held = await regRow(registrationId);
    expect(held.status).toBe('pending_payment');
    expect(held.hold_expires_at!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    // No ticket email yet; the seat counts.
    expect(emailsTo(email)).toHaveLength(0);
    expect((await marketer.get(`/v1/events/${event.id}/attendance`).expect(200)).body.counts).toMatchObject({ awaitingPayment: 1, seatsUsed: 1 });
    const ticket = (await pub.get(`/v1/public/event-tickets/${answer.token}`).expect(200)).body;
    expect(ticket).toMatchObject({ status: 'pending_payment', canPay: true, canCancel: true, qr: null, ticket: { name: 'VIP', kind: 'paid' }, order: { status: 'pending', total: '1499.00', currency: 'INR' }, receiptUrl: null });
    // The hosted checkout page of the mock gateway.
    const checkoutToken = tokenOf(answer.checkoutUrl, '/pay/mock/');
    const checkout = (await pub.get(`/v1/public/mock-gateway/checkouts/${checkoutToken}`).expect(200)).body;
    expect(checkout).toMatchObject({ status: 'open', amount: '1499.00', currency: 'INR', orderStatus: 'pending' });
    expect(checkout.returnUrl).toContain('/e/ticket/');
    await pub.get(`/v1/public/mock-gateway/checkouts/${checkoutToken}x`).expect(404);
    // Pay.
    const done = (await pub.post(`/v1/public/mock-gateway/checkouts/${checkoutToken}/complete`).send({ outcome: 'success' }).expect(200)).body;
    expect(done).toMatchObject({ status: 'succeeded', orderStatus: 'paid' });
    await pub.post(`/v1/public/mock-gateway/checkouts/${checkoutToken}/complete`).send({ outcome: 'success' }).expect(409);
    expect((await regRow(registrationId)).status).toBe('confirmed');
    // The confirmation (QR) and the receipt with the PDF.
    const mails = emailsTo(email);
    expect(mails.map((mail) => mail.message.subject)).toHaveLength(2);
    const receipt = mails.find((mail) => textOf(mail).includes('Payment receipt'))!;
    expect(textOf(receipt)).toContain('Includes GST at 18% (₹228.66)');
    expect(textOf(receipt)).toMatch(/R-\d{4}-\d{6}/);
    expect(receipt.message.attachments?.some((file) => String(file.filename).endsWith('.pdf'))).toBe(true);
    const after = (await pub.get(`/v1/public/event-tickets/${answer.token}`).expect(200)).body;
    expect(after).toMatchObject({ status: 'confirmed', canPay: false, canCancel: false, order: { status: 'paid' } });
    expect(after.qr).not.toBeNull();
    const pdf = await pub.get(after.receiptUrl.replace('/api', '')).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    // The purchase is on the person's timeline (journeys' purchase trigger, scoring).
    const purchase = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts.events WHERE contact_id = $1 AND type = 'purchase'`, [held.contact_id])).rows[0]!.n);
    expect(purchase).toBe(1);
    // A paid ticket is not cancelled by the registrant (the team refunds it).
    expect((await pub.post(`/v1/public/event-tickets/${answer.token}/cancel`).expect(409)).body.error.code).toBe('event_paid_use_refund');
    // Staff cancelling it is refused too (use a refund).
    expect((await marketer.post(`/v1/events/${event.id}/registrations/${registrationId}/cancel`).expect(409)).body.error.code).toBe('event_paid_use_refund');
  });

  it('the gateway webhook: signature checked, a replay changes nothing, a failed payment keeps the seat for another try', async () => {
    const event = await makeEvent(marketer, { capacity: 2 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '200' }).expect(201)).body.ticketTypes;
    const answer = (await register(event.publicKey, { first_name: 'Fail', email: `fail.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    const registrationId = registrationOf(answer.token);
    const orderId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM events.orders WHERE registration_id = $1`, [registrationId])).rows[0]!.id);
    const server = request(app.getHttpServer());
    const send = (body: object | null, signature?: string) => {
      const raw = JSON.stringify(body);
      return server.post(`/v1/public/payment-webhooks/mock-gateway/${LOTUS_ID}`).set('Content-Type', 'application/json').set('whinora-signature', signature ?? signWebhookBody([mockGatewaySecret(SECRET, LOTUS_ID)], raw)).send(raw);
    };
    const failed = { id: `evt_${randomUUID()}`, type: 'payment.failed', data: { orderId, amount: '200.00', currency: 'INR' } };
    await send(failed, 't=1,v1=00').expect(401);
    // QA-04: a correctly signed body that is not an object is refused as invalid, not a server error.
    expect((await send(null).expect(400)).body.error.code).toBe('webhook_body_invalid');
    const old = JSON.stringify(failed);
    await send(failed, signWebhookBody([mockGatewaySecret(SECRET, LOTUS_ID)], old, new Date(Date.now() - 10 * 60_000))).expect(401);
    // Another company's secret does not work.
    await send(failed, signWebhookBody([mockGatewaySecret(SECRET, DESERT_BLOOM_ID)], old)).expect(401);
    expect((await send(failed).expect(200)).body).toEqual({ received: true, duplicate: false });
    expect((await send(failed).expect(200)).body).toEqual({ received: true, duplicate: true });
    expect(emailsTo(`fail.${tag}@example.test`).map((mail) => textOf(mail)).join('\n')).toContain('did not go through');
    expect((await regRow(registrationId)).status).toBe('pending_payment');
    // Pay now again: a new checkout for a new order.
    const retry = (await pub.post(`/v1/public/event-tickets/${answer.token}/pay`).expect(200)).body;
    expect(retry.checkoutUrl).toContain('/pay/mock/');
    const newOrder = await asAdmin(async (client) => (await client.query<{ id: string; total: string }>(`SELECT id, total::text FROM events.orders WHERE registration_id = $1 AND status = 'pending'`, [registrationId])).rows[0]!);
    // Wrong money is not a payment.
    expect((await send({ id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { orderId: newOrder.id, amount: '1.00', currency: 'INR' } }).expect(200)).body.duplicate).toBe(false);
    expect((await regRow(registrationId)).status).toBe('pending_payment');
    await send({ id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { orderId: newOrder.id, amount: '200.00', currency: 'INR' } }).expect(200);
    expect((await regRow(registrationId)).status).toBe('confirmed');
  });

  it('a hold that runs out releases the seat to the waitlist; a payment after that is refunded by the system', async () => {
    const event = await makeEvent(marketer, { capacity: 1 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '300' }).expect(201)).body.ticketTypes;
    const first = (await register(event.publicKey, { first_name: 'Slow', email: `slow.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    const second = (await register(event.publicKey, { first_name: 'Waiting', email: `waiting.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    expect(second.status).toBe('waitlisted');
    expect(await payments.expireHolds(LOTUS_ID, new Date(Date.now() + 16 * 60_000))).toBeGreaterThanOrEqual(1);
    const slow = await regRow(registrationOf(first.token));
    expect(slow).toMatchObject({ status: 'cancelled', cancelled_by: 'payment' });
    // The waiting person moved up with 24 hours to pay.
    const moved = await regRow(registrationOf(second.token));
    expect(moved.status).toBe('pending_payment');
    expect(moved.hold_expires_at!.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(emailsTo(`waiting.${tag}@example.test`).map((mail) => textOf(mail)).join('\n')).toMatch(/pay/i);
    // The slow person pays on the old page anyway: the money goes back by itself.
    const checkoutToken = tokenOf(first.checkoutUrl, '/pay/mock/');
    await asAdmin((client) => client.query(`UPDATE events.orders SET status = 'pending' WHERE registration_id = $1`, [registrationOf(first.token)]));
    await pub.post(`/v1/public/mock-gateway/checkouts/${checkoutToken}/complete`).send({ outcome: 'success' }).expect(200);
    const order = await asAdmin(async (client) => (await client.query<{ status: string; refunded: string }>(`SELECT status, refunded::text FROM events.orders WHERE registration_id = $1`, [registrationOf(first.token)])).rows[0]!);
    expect(order).toMatchObject({ status: 'refunded', refunded: '300.000' });
    expect((await regRow(registrationOf(first.token))).status).toBe('cancelled');
  });

  it('promo codes at registration: the discount, and why a code is refused', async () => {
    const event = await makeEvent(marketer, { capacity: 10 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'VIP' }, kind: 'paid', price: '1000' }).expect(201)).body.ticketTypes;
    const free = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Entry' }, kind: 'free' }).expect(201)).body.ticketTypes.find((type: { kind: string }) => type.kind === 'free');
    await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'ONCE', kind: 'percent', value: 25, maxUses: 1 }).expect(201);
    expect((await pub.get(`/v1/public/events/${event.publicKey}`).expect(200)).body.hasPromo).toBe(true);
    const refused = async (code: string, ticketTypeId: string) => (await register(event.publicKey, { first_name: 'P', email: `p.${unique()}@example.test` }, { ticketTypeId, promoCode: code }).expect(400)).body.error.fields[0].code;
    expect(await refused('NOPE', types[0].id)).toBe('event_promo_not_valid');
    expect(await refused('once', free.id)).toBe('event_promo_not_for_ticket');
    const used = (await register(event.publicKey, { first_name: 'Promo', email: `promo.${tag}@example.test` }, { ticketTypeId: types[0].id, promoCode: ' once ' }).expect(201)).body;
    const order = await asAdmin(async (client) => (await client.query<{ total: string; discount: string }>(`SELECT total::text, discount::text FROM events.orders WHERE registration_id = $1`, [registrationOf(used.token)])).rows[0]!);
    expect(order).toEqual({ total: '750.000', discount: '250.000' });
    expect(await refused('ONCE', types[0].id)).toBe('event_promo_used_up');
    // A free ticket needs no payment.
    expect((await register(event.publicKey, { first_name: 'Free', email: `free.${tag}@example.test` }, { ticketTypeId: free.id }).expect(201)).body.status).toBe('confirmed');
  });

  it('refunds: partial keeps the ticket, full cancels it and moves the waitlist up; each with an email and the audit log', async () => {
    const event = await makeEvent(marketer, { capacity: 1 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '1000' }).expect(201)).body.ticketTypes;
    const buyer = `refund.${tag}@example.test`;
    const answer = (await register(event.publicKey, { first_name: 'Refund', email: buyer }, { ticketTypeId: types[0].id }).expect(201)).body;
    await pub.post(`/v1/public/mock-gateway/checkouts/${tokenOf(answer.checkoutUrl, '/pay/mock/')}/complete`).send({ outcome: 'success' }).expect(200);
    const waiting = (await register(event.publicKey, { first_name: 'Next', email: `next.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    expect(waiting.status).toBe('waitlisted');
    const orderId = (await owner.get(`/v1/events/${event.id}/orders`).expect(200)).body.items[0].id;
    expect((await manager.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ amount: '200' }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'reason', code: 'field_required' });
    expect((await manager.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ amount: '1200', reason: 'Too much' }).expect(400)).body.error.fields[0]).toMatchObject({ code: 'event_refund_amount_invalid' });
    expect((await manager.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ amount: '200', reason: 'Late start' }).expect(200)).body).toEqual({ refunded: true, full: false });
    expect((await regRow(registrationOf(answer.token))).status).toBe('confirmed');
    expect((await owner.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ reason: 'Cannot come' }).expect(200)).body).toEqual({ refunded: true, full: true });
    expect((await regRow(registrationOf(answer.token)))).toMatchObject({ status: 'cancelled', cancelled_by: 'refund' });
    expect((await regRow(registrationOf(waiting.token))).status).toBe('pending_payment');
    await owner.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ reason: 'Again' }).expect(409);
    const orders = (await owner.get(`/v1/events/${event.id}/orders`).expect(200)).body;
    expect(orders.items[0]).toMatchObject({ status: 'refunded', refunded: '1000.00' });
    expect(orders.items[0].refunds.map((refund: { amount: string }) => refund.amount)).toEqual(['200.00', '800.00']);
    expect(orders.revenue).toEqual([{ currency: 'INR', paid: '1000.00', refunded: '1000.00', net: '0.00' }]);
    expect(emailsTo(buyer).filter((mail) => textOf(mail).includes('Refunded'))).toHaveLength(2);
    const audit = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'event_refund' AND after->>'orderId' = $1`, [orderId])).rows[0]!.n);
    expect(audit).toBe(2);
  });

  it('the mock gateway is refused in production', async () => {
    const event = await makeEvent(marketer, { capacity: 5 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '100' }).expect(201)).body.ticketTypes;
    const config = app.get<AppConfig>(APP_CONFIG);
    const before = config.nodeEnv;
    (config as { nodeEnv: string }).nodeEnv = 'production';
    try {
      const answer = (await register(event.publicKey, { first_name: 'Prod', email: `prod.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
      expect(answer).toMatchObject({ status: 'pending_payment', checkoutUrl: null });
      expect((await pub.post(`/v1/public/event-tickets/${answer.token}/pay`).expect(409)).body.error.code).toBe('payments_mock_not_in_production');
      expect((await marketer.get(`/v1/events/${event.id}/tickets`).expect(200)).body.providerReady).toBe(false);
      await request(app.getHttpServer()).post(`/v1/public/payment-webhooks/mock-gateway/${LOTUS_ID}`).set('Content-Type', 'application/json').send('{}').expect(404);
    } finally {
      (config as { nodeEnv: string }).nodeEnv = before;
    }
  });

  it('pilot mode (hosted test site): the test gateway works in production', async () => {
    const event = await makeEvent(marketer, { capacity: 5 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '100' }).expect(201)).body.ticketTypes;
    const config = app.get<AppConfig>(APP_CONFIG) as { nodeEnv: string; pilotMode: boolean };
    const before = { nodeEnv: config.nodeEnv, pilotMode: config.pilotMode };
    config.nodeEnv = 'production';
    config.pilotMode = true;
    try {
      const answer = (await register(event.publicKey, { first_name: 'Pilot', email: `pilot.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
      expect(answer.status).toBe('pending_payment');
      expect(answer.checkoutUrl).toEqual(expect.any(String));
      expect((await marketer.get(`/v1/events/${event.id}/tickets`).expect(200)).body.providerReady).toBe(true);
    } finally {
      Object.assign(config, before);
    }
  });

  it('linked to WHIN-Finance (its mock): a payment link, the invoice when paid, a credit note for a refund', async () => {
    await desert.put('/v1/integrations/finance').send({ mode: 'mock', apiKey: FINANCE_KEY }).expect(200);
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'connected' WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]));
    const event = await makeEvent(desert, { capacity: 10 });
    const types = (await desert.post(`/v1/events/${event.id}/ticket-types`).send({ name: { ar: 'كبار الضيوف', en: 'VIP' }, kind: 'paid', price: '105' }).expect(201)).body;
    expect(types).toMatchObject({ currency: 'AED', provider: 'finance', tax: { label: 'VAT', rate: '5' } });
    const email = `finance.${tag}@example.test`;
    const answer = (await register(event.publicKey, { first_name: 'Omar', email }, { ticketTypeId: types.ticketTypes[0].id, language: 'ar' }).expect(201)).body;
    expect(answer.checkoutUrl).toContain('/pay/finance/');
    const token = tokenOf(answer.checkoutUrl, '/pay/finance/');
    expect((await pub.get(`/v1/public/mock-finance/pay/${token}`).expect(200)).body).toMatchObject({ status: 'pending', amount: '105.00', currency: 'AED', invoiceNumber: null });
    const paid = (await pub.post(`/v1/public/mock-finance/pay/${token}`).expect(200)).body;
    expect(paid.status).toBe('paid');
    expect(paid.invoiceNumber).toMatch(/^INV-MOCK-/);
    expect((await regRow(registrationOf(answer.token))).status).toBe('confirmed');
    // Finance does the tax when linked: the receipt names its invoice; no tax worked out here.
    // (Desert Bloom's email is in the sandbox: the emails are blocked and logged, the receipt is the same.)
    const orderId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM events.orders WHERE registration_id = $1`, [registrationOf(answer.token)])).rows[0]!.id);
    const receipt = (await payments.receiptData(DESERT_BLOOM_ID, orderId))!;
    expect(receipt.language).toBe('ar');
    expect(receipt.data).toMatchObject({ provider: 'finance', invoiceNumber: paid.invoiceNumber, tax: null, currency: 'AED', total: '105.00' });
    const blocked = await asAdmin(async (client) => (await client.query<{ kind: string; status: string }>(`SELECT kind, status FROM events.messages WHERE registration_id = $1`, [registrationOf(answer.token)])).rows);
    expect(blocked).toEqual(expect.arrayContaining([{ kind: 'receipt', status: 'blocked' }]));
    const orders = (await desert.get(`/v1/events/${event.id}/orders`).expect(200)).body;
    expect(orders.items[0]).toMatchObject({ provider: 'finance', status: 'paid', invoiceNumber: paid.invoiceNumber });
    await desert.post(`/v1/events/${event.id}/orders/${orders.items[0].id}/refund`).send({ amount: '50', reason: 'Goodwill' }).expect(200);
    const refund = (await desert.get(`/v1/events/${event.id}/orders`).expect(200)).body.items[0].refunds[0];
    expect(refund.creditNote).toMatch(/^CN-MOCK-/);
    // The inbound webhook was stored once and the mock's invoice exists.
    const inbox = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM integrations.inbox_events WHERE tenant_id = $1 AND event_type = 'payment_link.paid'`, [DESERT_BLOOM_ID])).rows[0]!.n);
    expect(inbox).toBe(1);
  });

  // ------------------------------------------------------------------ M14-04

  it('the seeded ended webinar: followed up with recording and survey links, no-shows, the thank-you journey', async () => {
    const detail = (await marketer.get(`/v1/events/${SEED.pastWebinar}`).expect(200)).body;
    expect(detail).toMatchObject({ ended: true, recordingUrl: 'https://video.lotus-home.example/festive-lighting', surveyUrl: expect.stringContaining('survey'), followUpsDoneAt: expect.any(String) });
    const list = (await marketer.get(`/v1/events/${SEED.pastWebinar}/registrations`).expect(200)).body.items;
    expect(list.filter((item: { noShowAt: string | null }) => item.noShowAt)).toHaveLength(3);
    const journey = (await marketer.get(`/v1/journeys/${SEED.thankYouJourney}`).expect(200)).body;
    expect(journey).toMatchObject({ status: 'live' });
  });

  it('follow-ups: attendance marked by the team, no-shows after the end, the emails through the guard, timeline, journeys and scores', async () => {
    const event = await makeEvent(marketer, { type: 'online', venueAddress: null, joinUrl: 'https://meet.lotus-home.example/follow-up-test', capacity: 50 });
    const came = `came.${tag}@example.test`;
    const missed = `missed.${tag}@example.test`;
    const a = (await register(event.publicKey, { first_name: 'Came', email: came }, { consents: ['email'] }).expect(201)).body;
    const b = (await register(event.publicKey, { first_name: 'Missed', email: missed }, { consents: [] }).expect(201)).body;
    // Before the start nobody can be marked.
    expect((await marketer.put(`/v1/events/${event.id}/registrations/${registrationOf(a.token)}/attendance`).send({ attended: true }).expect(409)).body.error.code).toBe('event_attendance_not_yet');
    // Recording link: online events only, https.
    expect((await marketer.put(`/v1/events/${event.id}/follow-up`).send({ recordingUrl: 'http://video.example/x' }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'recordingUrl', code: 'event_link_invalid' });
    await viewer.put(`/v1/events/${event.id}/follow-up`).send({ recordingUrl: 'https://video.lotus-home.example/r' }).expect(403);
    await marketer.put(`/v1/events/${event.id}/follow-up`).send({ recordingUrl: 'https://video.lotus-home.example/r', surveyUrl: 'https://forms.lotus-home.example/s' }).expect(200);
    // A journey for people who came to this event (another brand's event is refused).
    const desertEvent = (await desert.get('/v1/events').expect(200)).body.items[0].id;
    const definition = (eventId: string) => ({ trigger: { kind: 'event_attended', eventId }, entry: { reEntry: 'never' }, goal: null, start: 'tag', nodes: [{ id: 'tag', type: 'tag', position: { x: 0, y: 0 }, config: { add: [`came-${tag}`], remove: [], rescore: false } }], edges: [] });
    expect((await owner.post('/v1/journeys').send({ brandId: lotusHome, name: `Came ${tag} x`, definition: definition(desertEvent) })).status).toBe(400);
    const options = (await owner.get('/v1/journeys/options').expect(200)).body;
    expect(options.events.map((item: { id: string }) => item.id)).toContain(event.id);
    const journey = (await owner.post('/v1/journeys').send({ brandId: lotusHome, name: `Came ${tag}`, definition: definition(event.id) }).expect(201)).body.id;
    journeys.push(journey);
    await owner.post(`/v1/journeys/${journey}/activate`).expect(200);
    // The event took place (moved into the past).
    await asAdmin((client) => client.query(`UPDATE events.events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1`, [event.id]));
    await marketer.put(`/v1/events/${event.id}/registrations/${registrationOf(a.token)}/attendance`).send({ attended: true }).expect(200);
    await viewer.put(`/v1/events/${event.id}/registrations/${registrationOf(b.token)}/attendance`).send({ attended: true }).expect(403);
    // "Follow up now" is for events:edit; the automatic one waits for the promotional window.
    await viewer.post(`/v1/events/${event.id}/follow-up/run`).expect(403);
    const noon = noonIst();
    const result = await followUps.process(LOTUS_ID, event.id, noon, null);
    expect(result).toMatchObject({ attended: 1, noShows: 1 });
    expect((await marketer.post(`/v1/events/${event.id}/follow-up/run`).expect(409)).body.error.code).toBe('event_followup_done');
    // Came (email consent): the thank-you with the recording and survey links; Missed (no consent): blocked by the guard.
    const thanks = emailsTo(came).find((mail) => textOf(mail).includes('https://video.lotus-home.example/r'))!;
    expect(textOf(thanks)).toContain('https://forms.lotus-home.example/s');
    expect(thanks.message.headers['List-Unsubscribe']).toBeTruthy();
    expect(emailsTo(missed).some((mail) => textOf(mail).includes('https://video.lotus-home.example/r'))).toBe(false);
    const messages = await asAdmin(async (client) => (await client.query<{ registration_id: string; kind: string; status: string }>(`SELECT registration_id, kind, status FROM events.messages WHERE registration_id = ANY($1::uuid[]) AND kind IN ('thank_you', 'missed_you')`, [[registrationOf(a.token), registrationOf(b.token)]])).rows);
    expect(messages).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'thank_you', status: 'sent' }), expect.objectContaining({ kind: 'missed_you', status: 'blocked' })]));
    // The timeline and the registrant list.
    const contactA = (await regRow(registrationOf(a.token))).contact_id!;
    const contactB = (await regRow(registrationOf(b.token))).contact_id!;
    const types = await asAdmin(async (client) => (await client.query<{ contact_id: string; type: string }>(`SELECT contact_id, type FROM contacts.events WHERE contact_id = ANY($1::uuid[]) AND type IN ('event_attended', 'event_no_show')`, [[contactA, contactB]])).rows);
    expect(types).toEqual(expect.arrayContaining([{ contact_id: contactA, type: 'event_attended' }, { contact_id: contactB, type: 'event_no_show' }]));
    const regs = (await marketer.get(`/v1/events/${event.id}/registrations`).expect(200)).body.items;
    expect(regs.find((item: { email: string }) => item.email === missed).noShowAt).toBeTruthy();
    // Scores: the event rules of the company model.
    const parts = await asAdmin(async (client) => (await client.query<{ parts: Record<string, number> }>(`SELECT parts FROM scoring.scores WHERE contact_id = $1`, [contactA])).rows[0]?.parts ?? {});
    expect(parts['event-attended']).toBeGreaterThan(0);
    // Journeys: the attended trigger of this event enrols Came only.
    await app.get(JourneyEngine).runCompany(LOTUS_ID, new Date(noon.getTime() + 60_000), { journeyIds: [journey] });
    const enrolled = await asAdmin(async (client) => (await client.query<{ contact_id: string }>(`SELECT contact_id FROM journeys.enrolments WHERE journey_id = $1`, [journey])).rows.map((row) => row.contact_id));
    expect(enrolled).toEqual([contactA]);
    // A correction after the follow-up counts at once.
    await marketer.put(`/v1/events/${event.id}/registrations/${registrationOf(b.token)}/attendance`).send({ attended: true }).expect(200);
    const corrected = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts.events WHERE contact_id = $1 AND type = 'event_attended'`, [contactB])).rows[0]!.n);
    expect(corrected).toBe(1);
  });

  it('the automatic follow-up waits an hour after the end and for the promotional window (event time zone)', async () => {
    const event = { ends_at: new Date('2026-12-01T12:30:00Z'), time_zone: 'Asia/Kolkata', company_country: 'IN' };
    // 18:00 IST end: not before 19:00 IST.
    expect(followUps.dueNow(event, new Date('2026-12-01T13:00:00Z'))).toBe(false);
    expect(followUps.dueNow(event, new Date('2026-12-01T13:31:00Z'))).toBe(true);
    // 23:30 IST: inside the quiet hours (no marketing email at night).
    expect(followUps.dueNow(event, new Date('2026-12-01T18:00:00Z'))).toBe(false);
  });

  // ------------------------------------------------------------------ M14 system test fix round

  // The public registration limit per address: these tests register many people.
  beforeEach(() => asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:event-%'`)));

  const orderOf = (registrationId: string) => asAdmin(async (client) => (await client.query<{ id: string; status: string; total: string; discount: string; refunded: string }>(`SELECT id, status, total::text, discount::text, refunded::text FROM events.orders WHERE registration_id = $1 ORDER BY created_at`, [registrationId])).rows);
  const gatewayPaid = (order: { id: string; total: string }) => {
    const raw = JSON.stringify({ id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { orderId: order.id, amount: order.total.replace(/0$/, ''), currency: 'INR' } });
    return request(app.getHttpServer()).post(`/v1/public/payment-webhooks/mock-gateway/${LOTUS_ID}`).set('Content-Type', 'application/json').set('whinora-signature', signWebhookBody([mockGatewaySecret(SECRET, LOTUS_ID)], raw)).send(raw).expect(200);
  };

  it('MF1: a promo code that brings the price to 0 confirms the place at once (no order, no payment, the confirmation email, the use counted)', async () => {
    const event = await makeEvent(marketer, { capacity: 1 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Webinar pass' }, kind: 'paid', price: '499' }).expect(201)).body.ticketTypes;
    await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'FREE100', kind: 'percent', value: 100, maxUses: 1 }).expect(201);
    await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'MINUS600', kind: 'fixed', value: '600' }).expect(201);
    const email = `free100.${tag}@example.test`;
    const answer = (await register(event.publicKey, { first_name: 'Kavya', email }, { ticketTypeId: types[0].id, promoCode: 'free100' }).expect(201)).body;
    expect(answer.status).toBe('confirmed');
    expect(answer.checkoutUrl).toBeUndefined();
    expect(await orderOf(registrationOf(answer.token))).toEqual([]);
    const ticket = (await pub.get(`/v1/public/event-tickets/${answer.token}`).expect(200)).body;
    expect(ticket).toMatchObject({ status: 'confirmed', canPay: false });
    expect(ticket.qr).not.toBeNull();
    const mails = emailsTo(email);
    expect(mails).toHaveLength(1);
    expect(textOf(mails[0]!)).not.toContain('Payment receipt');
    const codes = (await marketer.get(`/v1/events/${event.id}/tickets`).expect(200)).body.promoCodes;
    expect(codes.find((code: { code: string }) => code.code === 'FREE100').uses).toBe(1);
    // A fixed amount above the price, from the waitlist: the place is confirmed when it opens.
    const waiting = (await register(event.publicKey, { first_name: 'Later', email: `minus.${tag}@example.test` }, { ticketTypeId: types[0].id, promoCode: 'MINUS600' }).expect(201)).body;
    expect(waiting.status).toBe('waitlisted');
    await marketer.post(`/v1/events/${event.id}/registrations/${registrationOf(answer.token)}/cancel`).expect(200);
    expect((await regRow(registrationOf(waiting.token))).status).toBe('confirmed');
    expect(await orderOf(registrationOf(waiting.token))).toEqual([]);
  });

  it('MF2: a payment after its hold ran out is late: cancelled by the payment, refunded, never oversold; the waitlist moves up', async () => {
    // The report's case: a ticket type with room for one.
    const event = await makeEvent(marketer, { capacity: 10 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '300', capacity: 1 }).expect(201)).body.ticketTypes;
    const b = (await register(event.publicKey, { first_name: 'B', email: `late-b.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    await asAdmin((client) => client.query(`UPDATE events.registrations SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [registrationOf(b.token)]));
    const c = (await register(event.publicKey, { first_name: 'C', email: `late-c.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    expect(c.status).toBe('pending_payment');
    await gatewayPaid((await orderOf(registrationOf(b.token)))[0]!);
    expect(await regRow(registrationOf(b.token))).toMatchObject({ status: 'cancelled', cancelled_by: 'payment' });
    expect((await orderOf(registrationOf(b.token)))[0]).toMatchObject({ status: 'refunded', refunded: '300.000' });
    expect((await regRow(registrationOf(c.token))).status).toBe('pending_payment');
    expect((await marketer.get(`/v1/events/${event.id}/tickets`).expect(200)).body.ticketTypes[0].sold).toBe(1);
    // The event full, someone waiting: the late payer's seat goes to them (their email from the worker).
    const full = await makeEvent(marketer, { capacity: 1 });
    const seat = (await marketer.post(`/v1/events/${full.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '300' }).expect(201)).body.ticketTypes;
    const slow = (await register(full.publicKey, { first_name: 'Slow', email: `late-slow.${tag}@example.test` }, { ticketTypeId: seat[0].id }).expect(201)).body;
    const next = `late-next.${tag}@example.test`;
    const wait = (await register(full.publicKey, { first_name: 'Next', email: next }, { ticketTypeId: seat[0].id }).expect(201)).body;
    expect(wait.status).toBe('waitlisted');
    await asAdmin((client) => client.query(`UPDATE events.registrations SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [registrationOf(slow.token)]));
    await gatewayPaid((await orderOf(registrationOf(slow.token)))[0]!);
    expect((await regRow(registrationOf(slow.token))).status).toBe('cancelled');
    expect((await regRow(registrationOf(wait.token))).status).toBe('pending_payment');
    expect(emailsTo(next).map((mail) => textOf(mail)).join('\n')).not.toMatch(/pay/i);
    await payments.runCompany(LOTUS_ID);
    expect(emailsTo(next).map((mail) => textOf(mail)).join('\n')).toMatch(/pay/i);
    const due = await asAdmin(async (client) => (await client.query<{ mail_due: string | null }>(`SELECT mail_due FROM events.registrations WHERE id = $1`, [registrationOf(wait.token)])).rows[0]!.mail_due);
    expect(due).toBeNull();
  });

  it('MF3: cancelling an event refunds what is left of a partly refunded order', async () => {
    const event = await makeEvent(marketer, { capacity: 5 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '449.10' }).expect(201)).body.ticketTypes;
    const answer = (await register(event.publicKey, { first_name: 'Part', email: `part.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    await pub.post(`/v1/public/mock-gateway/checkouts/${tokenOf(answer.checkoutUrl, '/pay/mock/')}/complete`).send({ outcome: 'success' }).expect(200);
    const orderId = (await orderOf(registrationOf(answer.token)))[0]!.id;
    await owner.post(`/v1/events/${event.id}/orders/${orderId}/refund`).send({ amount: '100', reason: 'Late start' }).expect(200);
    await owner.post(`/v1/events/${event.id}/cancel`).expect(200);
    expect((await orderOf(registrationOf(answer.token)))[0]).toMatchObject({ status: 'refunded', refunded: '449.100' });
  });

  it('CW5, CW6, CW7: the Finance mock page refused in production; the promo limit and value at the waitlist; receipt details for events:manage only', async () => {
    const config = app.get<AppConfig>(APP_CONFIG);
    const before = config.nodeEnv;
    (config as { nodeEnv: string }).nodeEnv = 'production';
    try {
      expect((await pub.get('/v1/public/mock-finance/pay/anything').expect(404)).body.error.code).toBe('payments_mock_not_in_production');
      expect((await pub.post('/v1/public/mock-finance/pay/anything').expect(404)).body.error.code).toBe('payments_mock_not_in_production');
    } finally {
      (config as { nodeEnv: string }).nodeEnv = before;
    }
    // CW6: a waiting person whose code was used up meanwhile pays the full price; a code edited after registering keeps its old value.
    const event = await makeEvent(marketer, { capacity: 1 });
    const types = (await marketer.post(`/v1/events/${event.id}/ticket-types`).send({ name: { en: 'Seat' }, kind: 'paid', price: '1000' }).expect(201)).body.ticketTypes;
    const once = (await marketer.post(`/v1/events/${event.id}/promo-codes`).send({ code: 'ONE', kind: 'percent', value: 10, maxUses: 1 }).expect(201)).body.promoCodes[0].id;
    const holder = (await register(event.publicKey, { first_name: 'Holder', email: `holder.${tag}@example.test` }, { ticketTypeId: types[0].id }).expect(201)).body;
    const w1 = (await register(event.publicKey, { first_name: 'W1', email: `w1.${tag}@example.test` }, { ticketTypeId: types[0].id, promoCode: 'ONE' }).expect(201)).body;
    const w2 = (await register(event.publicKey, { first_name: 'W2', email: `w2.${tag}@example.test` }, { ticketTypeId: types[0].id, promoCode: 'ONE' }).expect(201)).body;
    expect([w1.status, w2.status]).toEqual(['waitlisted', 'waitlisted']);
    await marketer.put(`/v1/events/${event.id}/promo-codes/${once}`).send({ code: 'ONE', kind: 'percent', value: 50, maxUses: 1 }).expect(200);
    await asAdmin((client) => client.query(`UPDATE events.registrations SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [registrationOf(holder.token)]));
    await payments.expireHolds(LOTUS_ID);
    expect((await regRow(registrationOf(w1.token))).status).toBe('pending_payment');
    await pub.post(`/v1/public/event-tickets/${w1.token}/pay`).expect(200);
    expect((await orderOf(registrationOf(w1.token)))[0]).toMatchObject({ total: '900.000', discount: '100.000' });
    // W1 holds the only use: W2 moves up next (one more place) without the code.
    await asAdmin((client) => client.query(`UPDATE events.events SET capacity = 2 WHERE id = $1`, [event.id]));
    await marketer.put(`/v1/events/${event.id}/ticket-types/${types[0].id}`).send({ name: { en: 'Seat' }, kind: 'paid', price: '1000' }).expect(200);
    const w2row = await asAdmin(async (client) => (await client.query<{ status: string; promo_code_id: string | null }>(`SELECT status, promo_code_id FROM events.registrations WHERE id = $1`, [registrationOf(w2.token)])).rows[0]!);
    expect(w2row).toEqual({ status: 'pending_payment', promo_code_id: null });
    // CW7: Viewer and Agency see no receipt company details.
    for (const agent of [viewer, agency]) expect((await agent.get('/v1/events/payment-settings').expect(200)).body).toMatchObject({ taxRegistration: null, address: null, canEdit: false });
    expect(typeof (await owner.get('/v1/events/payment-settings').expect(200)).body.taxRegistration).toBe('string');
  });

  it('CW2, CW3, CW4: a late scan after the follow-up is a correction (once); "Follow up now" outside the window queues the marketing emails', async () => {
    const event = await makeEvent(marketer, { capacity: 20 });
    const lateEmail = `late-scan.${tag}@example.test`;
    const late = (await register(event.publicKey, { first_name: 'Late', email: lateEmail }).expect(201)).body;
    const toggled = (await register(event.publicKey, { first_name: 'Toggle', email: `toggle.${tag}@example.test` }).expect(201)).body;
    await marketer.put(`/v1/events/${event.id}/follow-up`).send({ surveyUrl: 'https://forms.lotus-home.example/s2' }).expect(200);
    await asAdmin((client) => client.query(`UPDATE events.events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1`, [event.id]));
    // 23:30 IST: outside the promotional window. The marks and timeline happen now; the emails wait.
    const night = noonIst();
    night.setUTCHours(18, 0, 0, 0);
    const result = await followUps.process(LOTUS_ID, event.id, night, { id: 'x', name: 'Tester' });
    expect(result).toMatchObject({ attended: 0, noShows: 2, emails: 0, queued: 2 });
    const kinds = async () => asAdmin(async (client) => (await client.query<{ kind: string }>(`SELECT kind FROM events.messages WHERE registration_id = ANY($1::uuid[]) AND kind = 'missed_you'`, [[registrationOf(late.token), registrationOf(toggled.token)]])).rows);
    expect(await kinds()).toHaveLength(0);
    await followUps.runCompany(LOTUS_ID, night);
    expect(await kinds()).toHaveLength(0);
    await followUps.runCompany(LOTUS_ID, noonIst());
    expect(await kinds()).toHaveLength(2);
    // CW2: the offline scan reaches us after the follow-up ran.
    const lateId = registrationOf(late.token);
    const hash = await asAdmin(async (client) => (await client.query<{ ticket_hash: string }>(`SELECT ticket_hash FROM events.registrations WHERE id = $1`, [lateId])).rows[0]!.ticket_hash);
    const synced = (await owner.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 1', ops: [{ id: randomUUID(), hash, at: new Date(Date.now() - 2.5 * 3_600_000).toISOString() }] }).expect(200)).body;
    expect(synced.results[0].outcome).toBe('checked_in');
    const lateRow = await asAdmin(async (client) => (await client.query<{ no_show_at: Date | null; checked_in_at: Date | null; contact_id: string }>(`SELECT no_show_at, checked_in_at, contact_id FROM events.registrations WHERE id = $1`, [lateId])).rows[0]!);
    expect(lateRow.no_show_at).toBeNull();
    expect(lateRow.checked_in_at).not.toBeNull();
    const count = (contactId: string, type: string) => asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts.events WHERE contact_id = $1 AND type = $2 AND summary->>'eventId' = $3`, [contactId, type, event.id])).rows[0]!.n);
    expect(await count(lateRow.contact_id, 'event_attended')).toBe(1);
    // CW3: marks still change after the follow-up, but only the first change is recorded.
    const toggledId = registrationOf(toggled.token);
    for (const attended of [true, false, true, false]) await marketer.put(`/v1/events/${event.id}/registrations/${toggledId}/attendance`).send({ attended }).expect(200);
    const contact = (await regRow(toggledId)).contact_id!;
    expect(await count(contact, 'event_attended')).toBe(1);
    expect(await count(contact, 'event_no_show')).toBe(1);
    const row = await asAdmin(async (client) => (await client.query<{ no_show_at: Date | null; checked_in_at: Date | null }>(`SELECT no_show_at, checked_in_at FROM events.registrations WHERE id = $1`, [toggledId])).rows[0]!);
    expect(row.checked_in_at).toBeNull();
    expect(row.no_show_at).not.toBeNull();
  });
});
