// M22-03 / M22-04: online stores and payment providers on their local mocks.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_OWNER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth, runOpenSync } from '../../../../test/hub-helpers.js';
import { HubService } from './hub.service.js';
import { signatureHeaders } from './signatures.js';

const events = async (tenantId: string, source: string, type: string) =>
  (await asAdmin((db) => db.query<{ summary: Record<string, unknown>; amount: string | null; currency: string | null; contact_id: string }>(`SELECT summary, amount::numeric(16,2)::text AS amount, currency, contact_id FROM contacts.events WHERE tenant_id = $1 AND source = $2 AND type = $3 ORDER BY seq`, [tenantId, source, type]))).rows;

describe('M22-03 online stores', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let desert: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('Shopify: customers, orders as purchases (once), a part refund, left checkouts', async () => {
    expect((await connectOAuth(owner, 'shopify', { shopDomain: 'lotus-retail.myshopify.com' })).status).toBe('connected');
    const run = await runOpenSync(app, LOTUS_ID, 'shopify');
    expect(run.error).toBeNull();
    expect(run.counts!.customers).toMatchObject({ received: 6 });
    // Five orders: one cancelled is kept but is no purchase.
    expect(run.counts!.orders).toMatchObject({ received: 5, recorded: 4, skipped: 1 });
    expect(run.counts!.refunds).toMatchObject({ received: 1, recorded: 1 });
    // Three checkouts: one finished (an order), two left by known people.
    expect(run.counts!.checkouts).toMatchObject({ received: 3, recorded: 2, skipped: 1 });

    const purchases = await events(LOTUS_ID, 'shopify', 'purchase');
    expect(purchases).toHaveLength(4);
    expect(purchases[0]).toMatchObject({ amount: '2499.00', currency: 'INR', summary: { orderNumber: '#1001', item: 'Linen shirt', via: 'Shopify' } });
    // M24-02: a discount and coupon on the order are kept for discount sensitivity; none when there was none.
    expect(purchases[0]!.summary).not.toHaveProperty('discount');
    expect(purchases.find((one) => (one.summary as { orderNumber?: string }).orderNumber === '#1002')?.summary).toMatchObject({ discount: '100.00', coupon: 'WELCOME10' });
    const refunds = await events(LOTUS_ID, 'shopify', 'purchase_refunded');
    expect(refunds).toEqual([expect.objectContaining({ amount: '500.00', summary: expect.objectContaining({ orderNumber: '#1001' }) })]);
    expect(refunds[0]!.contact_id).toBe(purchases[0]!.contact_id);
    const left = await events(LOTUS_ID, 'shopify', 'checkout_abandoned');
    expect(left).toHaveLength(2);
    expect(left[0]!.amount).toBeNull();
    // The same in the CDP, kept once per provider id.
    const cdp = (await asAdmin((db) => db.query(`SELECT name, count(*)::int AS n FROM cdp.events WHERE tenant_id = $1 AND message_id LIKE 'shopify:%' GROUP BY name ORDER BY name`, [LOTUS_ID]))).rows;
    expect(cdp).toEqual([
      { name: 'Checkout Abandoned', n: 2 },
      { name: 'Order Completed', n: 4 },
      { name: 'Order Refunded', n: 1 },
    ]);
  });

  it('a new order arrives by webhook and again by sync: one purchase', async () => {
    const activity = (await owner.post('/v1/connectors/shopify/mock/activity').expect(200)).body;
    expect(activity).toMatchObject({ records: 1, webhook: { duplicate: false } });
    const event = (await owner.get('/v1/connectors/shopify').expect(200)).body.webhookEvents[0];
    expect(event).toMatchObject({ topic: 'orders/create', status: 'processed', counts: { orders: { recorded: 1 } } });
    await owner.post('/v1/connectors/shopify/sync').expect(200);
    const run = await runOpenSync(app, LOTUS_ID, 'shopify');
    expect(run.counts!.orders).toMatchObject({ received: 1, duplicates: 1, recorded: 0 });
    expect(await events(LOTUS_ID, 'shopify', 'purchase')).toHaveLength(5);
    // A new buyer was made (source Shopify) because the order had an email.
    const buyer = (await asAdmin((db) => db.query(`SELECT c.source FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id WHERE e.tenant_id = $1 AND e.type = 'purchase' AND e.source = 'shopify' ORDER BY e.seq DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(buyer.source).toBe('shopify');
  });

  it('WooCommerce (keys) and Magento: the same rules, their own shapes', async () => {
    const woo = (await desert.post('/v1/connectors/woocommerce/keys').send({ mode: 'mock', values: { storeUrl: 'https://shop.desertbloom.example', consumerKey: 'ck_mock_12345678', consumerSecret: 'cs_mock_12345678' } }).expect(200)).body;
    expect(woo).toMatchObject({ status: 'connected', credentialLast4: '5678' });
    expect(JSON.stringify(woo)).not.toContain('cs_mock_12345678');
    const wooRun = await runOpenSync(app, DESERT_BLOOM_ID, 'woocommerce');
    expect(wooRun.error).toBeNull();
    expect(wooRun.counts!.orders).toMatchObject({ received: 5, recorded: 4 });
    expect(wooRun.counts!.refunds).toMatchObject({ recorded: 1 });
    expect(wooRun.counts!.checkouts).toMatchObject({ recorded: 2 });
    const currency = (await asAdmin((db) => db.query(`SELECT currency FROM tenant.companies WHERE id = $1`, [DESERT_BLOOM_ID]))).rows[0].currency;
    expect((await events(DESERT_BLOOM_ID, 'woocommerce', 'purchase_refunded'))[0]).toMatchObject({ amount: '500.00', currency });

    expect((await desert.post('/v1/connectors/magento/keys').send({ mode: 'mock', values: { storeUrl: 'https://store.desertbloom.example', accessToken: 'mage_mock_token_1' } }).expect(200)).body.status).toBe('connected');
    const mageRun = await runOpenSync(app, DESERT_BLOOM_ID, 'magento');
    expect(mageRun.counts!.orders).toMatchObject({ received: 5, recorded: 4 });
    const activity = (await desert.post('/v1/connectors/magento/mock/activity').expect(200)).body;
    expect(activity.webhook.duplicate).toBe(false);
    const event = (await desert.get('/v1/connectors/magento').expect(200)).body.webhookEvents[0];
    expect(event).toMatchObject({ status: 'processed', counts: { orders: { recorded: 1 } } });
  });

  it('M22-04 Razorpay: paid, paid for a store order, failed, pending, and a part refund (paise to rupees)', async () => {
    const connected = (await owner.post('/v1/connectors/razorpay/keys').send({ mode: 'mock', values: { keyId: 'rzp_test_mock01', keySecret: 'rzp_secret_mock_0001' } }).expect(200)).body;
    expect(connected).toMatchObject({ status: 'connected', credentialLast4: '0001' });
    const run = await runOpenSync(app, LOTUS_ID, 'razorpay');
    expect(run.error).toBeNull();
    expect(run.counts!.payments).toMatchObject({ received: 4, recorded: 3, skipped: 1 });
    expect(run.counts!.refunds).toMatchObject({ received: 1, recorded: 1 });
    const purchases = await events(LOTUS_ID, 'razorpay', 'purchase');
    expect(purchases).toEqual([expect.objectContaining({ amount: '1499.00', currency: 'INR' })]);
    // The second payment was for Shopify order #1002, already a purchase: no second one.
    const received = await events(LOTUS_ID, 'razorpay', 'payment_received');
    expect(received).toEqual([expect.objectContaining({ amount: null, summary: expect.objectContaining({ orderNumber: '#1002', value: '1850.00' }) })]);
    const failed = await events(LOTUS_ID, 'razorpay', 'payment_failed');
    expect(failed).toEqual([expect.objectContaining({ summary: expect.objectContaining({ reason: 'payment_declined', method: 'upi' }) })]);
    expect(await events(LOTUS_ID, 'razorpay', 'purchase_refunded')).toEqual([expect.objectContaining({ amount: '500.00' })]);
    // No card or bank details are kept anywhere.
    const kept = JSON.stringify((await asAdmin((db) => db.query(`SELECT state FROM integrations.hub_records r JOIN integrations.hub_connections c ON c.id = r.connection_id WHERE c.tenant_id = $1 AND c.provider = 'razorpay'`, [LOTUS_ID]))).rows);
    expect(kept).not.toMatch(/card|vpa|bank|contact/i);
    // A webhook for a new payment: recorded once, and again by sync is no second purchase.
    expect((await owner.post('/v1/connectors/razorpay/mock/activity').expect(200)).body.webhook.duplicate).toBe(false);
    expect((await owner.get('/v1/connectors/razorpay').expect(200)).body.webhookEvents[0]).toMatchObject({ topic: 'payment.captured', status: 'processed', counts: { payments: { recorded: 1 } } });
    await owner.post('/v1/connectors/razorpay/sync').expect(200);
    expect((await runOpenSync(app, LOTUS_ID, 'razorpay')).counts!.payments).toMatchObject({ received: 1, duplicates: 1 });
  });

  it('M22-04 Stripe: cents and the company currency; a failed payment is a short code only', async () => {
    expect((await desert.post('/v1/connectors/stripe/keys').send({ mode: 'mock', values: { secretKey: 'sk_test_mock_000042' } }).expect(200)).body.status).toBe('connected');
    const run = await runOpenSync(app, DESERT_BLOOM_ID, 'stripe');
    expect(run.counts!.payments).toMatchObject({ received: 4, recorded: 3, skipped: 1 });
    const currency = (await asAdmin((db) => db.query(`SELECT currency FROM tenant.companies WHERE id = $1`, [DESERT_BLOOM_ID]))).rows[0].currency;
    expect((await events(DESERT_BLOOM_ID, 'stripe', 'purchase'))[0]).toMatchObject({ amount: '1499.00', currency });
    // The second payment names WooCommerce order 1002 of this company.
    expect(await events(DESERT_BLOOM_ID, 'stripe', 'payment_received')).toHaveLength(1);
    expect((await events(DESERT_BLOOM_ID, 'stripe', 'payment_failed'))[0]!.summary).toMatchObject({ reason: 'insufficient_funds' });
    const activity = (await desert.post('/v1/connectors/stripe/mock/activity').expect(200)).body;
    expect(activity.webhook.duplicate).toBe(false);
    expect((await desert.get('/v1/connectors/stripe').expect(200)).body.webhookEvents[0]).toMatchObject({ topic: 'payment_intent.succeeded', status: 'processed' });
  });
  /** Changes a practice provider's record (and moves it to the end, so the next sync reads it). */
  const change = (tenantId: string, provider: string, object: string, externalId: string, patch: Record<string, unknown>) =>
    asAdmin((db) => db.query(`UPDATE integrations.hub_mock_objects SET data = data || $5::jsonb, seq = nextval('integrations.hub_mock_objects_seq_seq') WHERE tenant_id = $1 AND provider = $2 AND object = $3 AND external_id = $4`, [tenantId, provider, object, externalId, JSON.stringify(patch)]));
  const sync = async (agent: request.Agent, tenantId: string, provider: string) => {
    await agent.post(`/v1/connectors/${provider}/sync`).expect(200);
    const run = await runOpenSync(app, tenantId, provider);
    expect(run.error).toBeNull();
    return run.counts!;
  };

  it('an order cancelled and back again is still one purchase (review issue 2)', async () => {
    const before = (await events(LOTUS_ID, 'shopify', 'purchase')).length;
    const order = (await asAdmin((db) => db.query(`SELECT external_id FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'shopify' AND object = 'orders' AND data->>'name' = '#1001'`, [LOTUS_ID]))).rows[0].external_id as string;
    await change(LOTUS_ID, 'shopify', 'orders', order, { cancelled_at: '2026-12-01T10:00:00Z' });
    expect((await sync(owner, LOTUS_ID, 'shopify')).orders).toMatchObject({ received: 1, skipped: 1, recorded: 0 });
    await change(LOTUS_ID, 'shopify', 'orders', order, { cancelled_at: null });
    expect((await sync(owner, LOTUS_ID, 'shopify')).orders).toMatchObject({ received: 1, duplicates: 1, recorded: 0 });
    expect(await events(LOTUS_ID, 'shopify', 'purchase')).toHaveLength(before);
  });

  it('a payment captured, failed and captured again is one purchase and no failure (review issue 2)', async () => {
    const purchases = (await events(LOTUS_ID, 'razorpay', 'purchase')).length;
    const failures = (await events(LOTUS_ID, 'razorpay', 'payment_failed')).length;
    const payment = (await asAdmin((db) => db.query(`SELECT external_id FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'razorpay' AND object = 'payments' AND data->>'status' = 'captured' AND data->'notes' = '{}'::jsonb ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0].external_id as string;
    await change(LOTUS_ID, 'razorpay', 'payments', payment, { status: 'failed', error_reason: 'payment_declined' });
    expect((await sync(owner, LOTUS_ID, 'razorpay')).payments).toMatchObject({ received: 1, duplicates: 1, recorded: 0 });
    await change(LOTUS_ID, 'razorpay', 'payments', payment, { status: 'captured' });
    expect((await sync(owner, LOTUS_ID, 'razorpay')).payments).toMatchObject({ received: 1, duplicates: 1, recorded: 0 });
    expect(await events(LOTUS_ID, 'razorpay', 'purchase')).toHaveLength(purchases);
    expect(await events(LOTUS_ID, 'razorpay', 'payment_failed')).toHaveLength(failures);
  });

  it('a signed webhook replayed with a new event-id header is a duplicate (the id comes from the signed body)', async () => {
    const row = (await asAdmin((db) => db.query(`SELECT id, webhook_secret_encrypted FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = 'razorpay'`, [LOTUS_ID]))).rows[0];
    const secret = app.get(HubService).box.open(row.webhook_secret_encrypted, `${LOTUS_ID}/hub:razorpay/webhook`);
    const email = (await asAdmin((db) => db.query(`SELECT email FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND email IS NOT NULL AND erased_at IS NULL ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0].email;
    const entity = { id: 'pay_replay_0001', entity: 'payment', amount: 99900, currency: 'INR', status: 'captured', email, method: 'card', notes: {}, created_at: Math.floor(Date.now() / 1000) };
    const body = JSON.stringify({ entity: 'event', event: 'payment.captured', payload: { payment: { entity } }, created_at: entity.created_at });
    const path = `/v1/public/connector-webhooks/${row.id}`;
    const apiUrl = (app.get(HubService) as unknown as { config: { apiPublicUrl: string } }).config.apiPublicUrl;
    const send = (eventId: string) => {
      const call = request(app.getHttpServer()).post(path).set('content-type', 'application/json').set('x-razorpay-event-id', eventId);
      for (const [name, value] of Object.entries(signatureHeaders('razorpay', secret, body, { method: 'POST', url: `${apiUrl}${path}` }))) call.set(name, value);
      return call.send(body);
    };
    const purchases = (await events(LOTUS_ID, 'razorpay', 'purchase')).length;
    expect((await send('evt_first').expect(200)).body).toEqual({ received: true, duplicate: false });
    expect((await send('evt_second_made_up').expect(200)).body).toEqual({ received: true, duplicate: true });
    expect(await events(LOTUS_ID, 'razorpay', 'purchase')).toHaveLength(purchases + 1);
  });
});
