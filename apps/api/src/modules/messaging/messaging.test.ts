// M07-09: WhatsApp / SMS providers through the API — the seeded set-ups, saving providers (keys
// sealed, last 4 only), connection tests that never leave this computer, rates as decimals,
// primary + failover (only on provider failures, never on a compliance block), cost per message
// charged to the campaign, signed webhooks (mock, Meta, Twilio) → status and STOP, roles, company
// isolation and audit. Changes are made on Lotus Kids (no seeded set-up) and removed afterwards;
// Lotus Home's seeded set-ups are only read and sent through.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_DLT, SEED_MESSAGING } from '../../../scripts/seed-messaging.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { type DefaultMessagingDelivery, MESSAGING_DELIVERY } from './delivery.js';
import { META_SIGNATURE_HEADER, metaSignature } from './providers/meta-cloud.js';
import { TWILIO_SIGNATURE_HEADER, twilioSignature } from './providers/twilio.js';

const contact = (company: 'a' | 'b', n: number) => `c0c00000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const LOTUS_HOME_SMS_OK = contact('b', 10);
const LOTUS_HOME_SMS_DND = contact('b', 22);
const LOTUS_KIDS_SMS = contact('b', 4);
const fixture = (name: string) => readFileSync(new URL(`./providers/fixtures/${name}`, import.meta.url), 'utf8');
const unique = () => Math.random().toString(36).slice(2, 8);
const indianMobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe('WhatsApp and SMS providers (M07-09)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let delivery: DefaultMessagingDelivery;
  let home: string;
  let kids: string;
  const started = new Date();

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAILER).useValue(mailer).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    delivery = app.get(MESSAGING_DELIVERY);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  });
  afterAll(async () => {
    // Leave the shared sample data as it was: Lotus Kids' set-ups and every message this run sent.
    await asAdmin(async (client) => {
      await client.query('DELETE FROM messaging.messages WHERE created_at >= $1 AND tenant_id = $2', [started, LOTUS_ID]);
      await client.query('DELETE FROM messaging.provider_configs WHERE brand_id = $1', [kids]);
      await client.query('DELETE FROM messaging.channel_settings WHERE brand_id = $1', [kids]);
    });
    await app.close();
  });

  const audits = (type: string, id: string) =>
    asAdmin(async (client) => (await client.query('SELECT action, before, after FROM audit.entries WHERE record_type = $1 AND record_id = $2 ORDER BY occurred_at, seq', [type, id])).rows);

  it('lists each brand’s WhatsApp and SMS set-up: sender, primary provider, rates as decimals, never a key', async () => {
    const { body } = await owner.get('/v1/messaging/channels').expect(200);
    const [lotusHome, lotusKids] = body.items;
    expect(lotusHome.brand.name).toBe('Lotus Home');
    expect(lotusHome.whatsapp.primary).toMatchObject({ id: SEED_MESSAGING.lotusWhatsApp, provider: 'mock', mode: 'mock', status: 'connected', secretLast4: null });
    expect(lotusHome.whatsapp.sender).toEqual({ displayNumber: '+912255550100' });
    expect(lotusHome.sms.sender).toMatchObject({ senderId: 'LOTUSH', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId });
    expect(lotusHome.sms.primary.rates).toContainEqual({ country: 'IN', category: 'promotional', price: '0.1800', currency: 'INR' });
    expect(lotusHome.sms.primary.webhookUrl).toMatch(new RegExp(`/v1/messaging/webhooks/${SEED_MESSAGING.lotusSms}$`));
    expect(lotusHome.sms.failover).toBeNull();
    expect(lotusKids.whatsapp).toEqual({ sender: {}, primary: null, failover: null });
    expect(JSON.stringify(body)).not.toMatch(/secrets|webhook_secret|whsec_/);
    // Desert Bloom: SMS with the AD- sender.
    const desertView = (await desert.get('/v1/messaging/channels').expect(200)).body.items[0];
    expect(desertView.sms.sender).toMatchObject({ senderId: 'AD-DESERT' });
  });

  it('roles: viewers read but cannot change; marketers cannot set up providers; agency sees its brands only; other companies get 404', async () => {
    await viewer.get('/v1/messaging/channels').expect(200);
    await viewer.put(`/v1/messaging/channels/${kids}/sms/providers/primary`).send({ provider: 'mock' }).expect(403);
    await marketer.put(`/v1/messaging/channels/${kids}/sms/sender`).send({ senderId: 'LOTUSK' }).expect(403);
    const agencyView = (await agency.get('/v1/messaging/channels').expect(200)).body.items;
    expect(agencyView.map((item: { brand: { name: string } }) => item.brand.name)).toEqual(['Lotus Home']);
    await agency.get(`/v1/messaging/channels/${kids}`).expect(404);
    await desert.get(`/v1/messaging/channels/${home}`).expect(404);
    await owner.get(`/v1/messaging/channels/${home}/fax/messages`).expect(404);
  });

  it('saves a live Meta Cloud API set-up: keys sealed, only the last 4 shown; the test never calls Meta here', async () => {
    const missing = await owner.put(`/v1/messaging/channels/${kids}/whatsapp/providers/primary`).send({ provider: 'meta_cloud', mode: 'live', settings: { phoneNumberId: '106540352242922', wabaId: '102290129340398' } }).expect(422);
    expect(missing.body.error.code).toBe('credential_required');
    await owner.put(`/v1/messaging/channels/${kids}/whatsapp/providers/primary`).send({ provider: 'meta_cloud', mode: 'live', settings: {} }).expect(400);
    await owner.put(`/v1/messaging/channels/${kids}/whatsapp/providers/primary`).send({ provider: 'twilio' }).expect(400);
    const saved = await owner
      .put(`/v1/messaging/channels/${kids}/whatsapp/providers/primary`)
      .send({ provider: 'meta_cloud', mode: 'live', settings: { phoneNumberId: '106540352242922', wabaId: '102290129340398' }, secrets: { accessToken: 'EAAG-kids-token-NeverReal-K1DS', appSecret: 'kids-app-secret-for-tests', verifyToken: 'kids-verify-token' } })
      .expect(200);
    const view = saved.body.whatsapp.primary;
    expect(view).toMatchObject({ provider: 'meta_cloud', mode: 'live', secretLast4: 'K1DS', status: 'not_connected' });
    expect(JSON.stringify(saved.body)).not.toContain('EAAG-kids-token');
    const stored = await asAdmin(async (client) => (await client.query('SELECT secrets_encrypted FROM messaging.provider_configs WHERE id = $1', [view.id])).rows[0]);
    expect(stored.secrets_encrypted).toMatch(/^v1\./);
    expect(stored.secrets_encrypted).not.toContain('kids-app-secret');
    const before = delivery.captured.length;
    const test = (await owner.post(`/v1/messaging/channels/${kids}/whatsapp/providers/primary/test`).expect(200)).body;
    expect(test).toMatchObject({ ok: false, reason: 'live_sending_off' });
    expect(delivery.captured.length).toBe(before);
    const entries = await audits('messaging_provider', view.id);
    expect(entries.map((entry) => entry.action)).toEqual(['create', 'test']);
    expect(entries[0].after).toMatchObject({ provider: 'meta_cloud', mode: 'live', keyEnding: 'K1DS' });
    expect(JSON.stringify(entries)).not.toContain('kids-app-secret');
  });

  it('Meta webhooks: the subscription handshake needs our verify token; events need Meta’s signature; replays are stored once', async () => {
    const config = (await owner.get(`/v1/messaging/channels/${kids}`).expect(200)).body.whatsapp.primary;
    const challenge = await request(app.getHttpServer()).get(`/v1/messaging/webhooks/${config.id}`).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'kids-verify-token', 'hub.challenge': '1158201444' }).expect(200);
    expect(challenge.text).toBe('1158201444');
    await request(app.getHttpServer()).get(`/v1/messaging/webhooks/${config.id}`).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' }).expect(403);
    const raw = fixture('meta-status-delivered.json');
    const post = (body: string, signature: string) => request(app.getHttpServer()).post(`/v1/messaging/webhooks/${config.id}`).set('content-type', 'application/json').set(META_SIGNATURE_HEADER, signature).send(body);
    await post(raw, metaSignature('another-secret', raw)).expect(401);
    const first = (await post(raw, metaSignature('kids-app-secret-for-tests', raw)).expect(200)).body;
    expect(first).toMatchObject({ received: 3, stored: 3, duplicates: 0 });
    const again = (await post(raw, metaSignature('kids-app-secret-for-tests', raw)).expect(200)).body;
    expect(again).toMatchObject({ received: 3, stored: 0, duplicates: 3 });
  });

  it('failover needs a primary; rates are decimal text, one per country and category', async () => {
    const refused = await owner.put(`/v1/messaging/channels/${kids}/sms/providers/failover`).send({ provider: 'mock' }).expect(409);
    expect(refused.body.error.code).toBe('messaging_failover_needs_primary');
    await owner.put(`/v1/messaging/channels/${kids}/sms/providers/primary`).send({ provider: 'mock', settings: { simulateFailure: true } }).expect(200);
    await owner.put(`/v1/messaging/channels/${kids}/sms/providers/failover`).send({ provider: 'mock' }).expect(200);
    await owner.put(`/v1/messaging/channels/${kids}/sms/sender`).send({ senderId: 'LOTUSK', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId }).expect(200);
    const asNumber = await owner.put(`/v1/messaging/channels/${kids}/sms/providers/failover/rates`).send({ rates: [{ country: 'IN', category: 'transactional', price: 0.14, currency: 'INR' }] }).expect(400);
    expect(asNumber.body.error.fields[0].field).toBe('rates[0].price');
    const twice = await owner
      .put(`/v1/messaging/channels/${kids}/sms/providers/failover/rates`)
      .send({ rates: [{ country: 'IN', category: 'transactional', price: '0.14', currency: 'INR' }, { country: 'in', category: 'transactional', price: '0.15', currency: 'INR' }] })
      .expect(400);
    expect(twice.body.error.fields[0].code).toBe('messaging_rate_duplicate');
    const saved = await owner.put(`/v1/messaging/channels/${kids}/sms/providers/failover/rates`).send({ rates: [{ country: 'IN', category: 'transactional', price: '0.1425', currency: 'inr' }] }).expect(200);
    expect(saved.body.sms.failover.rates).toEqual([{ country: 'IN', category: 'transactional', price: '0.1425', currency: 'INR' }]);
    await owner.delete(`/v1/messaging/channels/${kids}/sms/providers/primary`).expect(409);
  });

  it('a provider error on the primary fails over to the second provider; the cost comes from the provider used', async () => {
    const { body } = await marketer.post(`/v1/messaging/channels/${kids}/sms/test-send`).send({ contactId: LOTUS_KIDS_SMS, category: 'transactional', text: 'Your order LR-2026 is ready', dltTemplateId: SEED_DLT.templateId }).expect(200);
    expect(body).toMatchObject({ status: 'sent', failover: true, cost: { amount: '0.1425', currency: 'INR' }, failure: null });
    expect(body.attempts).toEqual([
      { provider: 'mock', role: 'primary', mode: 'mock', result: 'provider_error' },
      { provider: 'mock', role: 'failover', mode: 'mock', result: 'sent' },
    ]);
    expect(body.compliance.decision).toBe('allow');
    const row = await asAdmin(async (client) => (await client.query('SELECT status, failover, cost::text AS cost, compliance FROM messaging.messages WHERE id = $1', [body.messageId])).rows[0]);
    expect(row).toMatchObject({ status: 'sent', failover: true, cost: '0.1425' });
    expect(row.compliance).toMatchObject({ decision: 'allow', stage: 'send', pack: 'IN' });
    const entries = await audits('messaging_message', body.messageId);
    expect(entries[0].after).toMatchObject({ result: 'sent', failover: true, cost: '0.1425 INR', providers: 'primary:mock:provider_error, failover:mock:sent' });
  });

  it('a Compliance guard block never reaches any provider and never fails over', async () => {
    const before = delivery.captured.length;
    const { body } = await marketer.post(`/v1/messaging/channels/${home}/sms/test-send`).send({ contactId: LOTUS_HOME_SMS_DND, category: 'promotional', text: 'Diwali offer', dltTemplateId: SEED_DLT.templateId }).expect(200);
    expect(body).toMatchObject({ status: 'blocked', attempts: [], failover: false, cost: null });
    expect(body.compliance.reasons.map((reason: { code: string }) => reason.code)).toContain('dnd_registered');
    expect(delivery.captured.length).toBe(before);
  });

  it('Lotus Home SMS on the mock: sent with the DLT ids, cost charged to the campaign, statuses move forward only', async () => {
    const campaignId = await asAdmin(async (client) => (await client.query<{ id: string }>('SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 ORDER BY created_at LIMIT 1', [LOTUS_ID])).rows[0]!.id);
    const sent = (await marketer.post(`/v1/messaging/channels/${home}/sms/test-send`).send({ contactId: LOTUS_HOME_SMS_OK, category: 'transactional', text: 'Your order is ready', dltTemplateId: SEED_DLT.templateId, campaignId }).expect(200)).body;
    expect(sent).toMatchObject({ status: 'sent', failover: false, cost: { amount: '0.1400', currency: 'INR' }, to: '+919820079190' });
    const request = JSON.parse(delivery.captured.at(-1)!.body!);
    expect(request.sender).toEqual({ senderId: 'LOTUSH', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId, dltTemplateId: SEED_DLT.templateId });
    const costs = (await owner.get('/v1/messaging/costs').query({ campaignId }).expect(200)).body.items;
    expect(costs.find((item: { channel: string }) => item.channel === 'sms')).toMatchObject({ currency: 'INR' });
    expect(Number(costs.find((item: { channel: string }) => item.channel === 'sms').amount)).toBeGreaterThanOrEqual(0.14);
    await owner.post(`/v1/messaging/channels/${home}/sms/simulate`).send({ type: 'read', messageId: sent.messageId }).expect(200);
    await owner.post(`/v1/messaging/channels/${home}/sms/simulate`).send({ type: 'delivered', messageId: sent.messageId }).expect(200);
    const list = (await viewer.get(`/v1/messaging/channels/${home}/sms/messages`).expect(200)).body.items;
    const mine = list.find((item: { id: string }) => item.id === sent.messageId);
    expect(mine).toMatchObject({ status: 'read', decision: 'allow' });
    // Viewers do not see whole numbers.
    expect(mine.to).toMatch(/•/);
    await marketer.post(`/v1/messaging/channels/${home}/sms/simulate`).send({ type: 'read', messageId: sent.messageId }).expect(403);
  });

  it('an inbound STOP (mock and Twilio-signed) withdraws that channel’s consent; the guard then blocks', async () => {
    const phone = indianMobile();
    const person = (await owner.post('/v1/contacts').send({ firstName: 'Stop', lastName: unique(), phone, brandIds: [kids], language: 'en' }).expect(201)).body;
    await owner.post(`/v1/contacts/${person.id}/consent`).send({ purpose: 'sms', status: 'given' }).expect(201);
    const result = (await owner.post(`/v1/messaging/channels/${kids}/sms/simulate`).send({ type: 'stop', phone }).expect(200)).body;
    expect(result).toMatchObject({ type: 'inbound', stored: 1, optedOut: 1 });
    expect((await owner.get(`/v1/contacts/${person.id}`).expect(200)).body.consents.sms).toBe('withdrawn');
    const check = (await marketer.post('/v1/compliance/check').send({ channel: 'sms', category: 'promotional', contactId: person.id, scheduledAt: '2027-01-12T11:00:00+05:30' }).expect(200)).body;
    expect(check.reasons.map((reason: { code: string }) => reason.code)).toContain('consent_withdrawn');

    // A Twilio set-up (live mode, never called here) receives Twilio-signed form posts.
    const saved = (await owner.put(`/v1/messaging/channels/${kids}/sms/providers/failover`).send({ provider: 'twilio', mode: 'live', settings: { accountSid: 'AC00000000000000000000000000000000' }, secrets: { authToken: 'twilio-kids-token' } }).expect(200)).body;
    const config = saved.sms.failover;
    // CW-8: the rates are kept when the provider changes (switching to try one and back loses no prices).
    expect(config.rates).toEqual([{ country: 'IN', category: 'transactional', price: '0.1425', currency: 'INR' }]);
    const raw = fixture('twilio-inbound-stop.txt');
    const post = (signature: string) => request(app.getHttpServer()).post(`/v1/messaging/webhooks/${config.id}`).set('content-type', 'application/x-www-form-urlencoded').set(TWILIO_SIGNATURE_HEADER, signature).send(raw);
    await post(twilioSignature('wrong-token', config.webhookUrl, new URLSearchParams(raw))).expect(401);
    const ok = (await post(twilioSignature('twilio-kids-token', config.webhookUrl, new URLSearchParams(raw))).expect(200)).body;
    expect(ok).toMatchObject({ received: 1, stored: 1 });
    const event = await asAdmin(async (client) => (await client.query('SELECT keyword, outcome FROM messaging.provider_events WHERE config_id = $1', [config.id])).rows[0]);
    expect(event.keyword).toBe('stop');
    // Removing the failover is allowed; then the primary.
    await owner.delete(`/v1/messaging/channels/${kids}/sms/providers/failover`).expect(200);
    const after = (await owner.delete(`/v1/messaging/channels/${kids}/sms/providers/primary`).expect(200)).body;
    expect(after.sms).toMatchObject({ primary: null, failover: null });
  });

  it('a channel with no provider fails the send with a reason (after the guard allowed it)', async () => {
    const { body } = await marketer.post(`/v1/messaging/channels/${kids}/sms/test-send`).send({ contactId: LOTUS_KIDS_SMS, category: 'transactional', text: 'Hello', dltTemplateId: SEED_DLT.templateId }).expect(200);
    expect(body).toMatchObject({ status: 'failed', failure: 'provider_not_set', attempts: [] });
    await marketer.post(`/v1/messaging/channels/${kids}/sms/test-send`).send({ contactId: contact('a', 4), category: 'transactional', text: 'x' }).expect(400);
    await viewer.post(`/v1/messaging/channels/${home}/sms/test-send`).send({ contactId: LOTUS_HOME_SMS_OK, category: 'transactional', text: 'x' }).expect(403);
  });
});
