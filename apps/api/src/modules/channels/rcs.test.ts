// M20-05: RCS business messages over the API — the agent set-up (practice or Google RBM; key sealed,
// last 4 shown; tested; audited), a rich-card test through the Compliance guard (RCS consent, the
// promotional window) and the Send Governor, signed webhooks accepted once (delivered, read, a STOP
// reply withdraws RCS consent), a number that cannot get RCS is not sent and asks for its fallback.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { ConsentService } from '../contacts/consent.service.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { webhookBody } from './rbm.js';
import { RcsService } from './rcs.service.js';

// 10:30 in Dubai: inside the UAE promotional window (09:00–18:00).
const MORNING = new Date('2027-03-10T06:30:00Z');
const EVENING = new Date('2027-03-10T16:00:00Z');

describe('M20-05 RCS business messages', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let ownerId: string;
  const brand = randomUUID();
  let reachable: string;
  let unreachable: string;
  let providerId: string;
  const card = { kind: 'card', title: 'Weekend offer', text: '20% off garden furniture', imageUrl: 'https://desert.example/garden.jpg', buttons: [{ type: 'url', text: 'Shop now', url: 'https://desert.example/sale' }, { type: 'reply', text: 'Not now' }] };
  const company = (): CompanyContext => ({ tenantId: DESERT_BLOOM_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });

  async function consent(contactId: string) {
    await app.get(Database).inTenant(DESERT_BLOOM_ID, (client) => app.get(ConsentService).record(client, { contactId, purpose: 'rcs', status: 'given', source: 'form', proof: 'RCS test', recordedBy: null }));
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    ownerId = (await asAdmin((admin) => admin.query(`SELECT id FROM identity.users WHERE email = $1`, [DESERT_OWNER]))).rows[0].id;
    await asAdmin((admin) => admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [brand, DESERT_BLOOM_ID, `RCS ${brand.slice(0, 6)}`]));
    const tag = brand.slice(0, 4).replace(/\D/g, '1').padEnd(4, '1');
    reachable = (await owner.post('/v1/contacts').send({ firstName: 'Rana', lastName: 'Rcs', phone: `+97150${tag}123`, brandIds: [brand] }).expect(201)).body.id;
    unreachable = (await owner.post('/v1/contacts').send({ firstName: 'Omar', lastName: 'Rcs', phone: `+97150${tag}129`, brandIds: [brand] }).expect(201)).body.id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[brand]]));
    await app?.close();
  });

  it('Settings › Channels › RCS: practice or Google RBM; the key sealed (last 4); tests; audited', async () => {
    const empty = (await owner.get('/v1/channels/rcs/setup').expect(200)).body;
    expect(empty.providers.map((item: { id: string }) => item.id)).toEqual(['practice', 'google_rbm']);
    expect(empty.items.find((item: { brand: { id: string } }) => item.brand.id === brand).setup).toBeNull();
    await owner.get('/v1/channels/fax/setup').expect(404);
    expect((await owner.put(`/v1/channels/rcs/setup/${brand}`).send({ provider: 'google_rbm', mode: 'live', settings: {} }).expect(400)).body.error.fields.map((item: { field: string }) => item.field)).toEqual(['settings.agentId']);
    expect((await owner.put(`/v1/channels/rcs/setup/${brand}`).send({ provider: 'google_rbm', mode: 'live', settings: { agentId: 'desert_agent' } }).expect(400)).body.error.fields[0].field).toBe('key');
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const key = JSON.stringify({ type: 'service_account', project_id: 'desert-rbm', private_key: rsa.privateKey, client_email: 'rbm@desert-rbm.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token' });
    const live = (await owner.put(`/v1/channels/rcs/setup/${brand}`).send({ provider: 'google_rbm', mode: 'live', settings: { agentId: 'desert_agent' }, key }).expect(200)).body;
    expect(live).toMatchObject({ provider: 'google_rbm', mode: 'live', keyEnding: expect.stringMatching(/^.{4}$/), status: 'not_tested', webhookUrl: expect.stringMatching(/\/v1\/channels\/webhooks\/[0-9a-f-]{36}$/) });
    expect(JSON.stringify((await owner.get('/v1/channels/rcs/setup').expect(200)).body)).not.toContain(rsa.privateKey.slice(40, 80));
    // Live, with the company's Live sending switch off: refused before any provider is called.
    expect((await owner.post(`/v1/channels/rcs/setup/${brand}/test`).expect(200)).body).toMatchObject({ status: 'failed', testCode: 'live_sending_off' });
    const practice = (await owner.put(`/v1/channels/rcs/setup/${brand}`).send({ provider: 'practice', settings: { agentName: 'Desert practice agent' } }).expect(200)).body;
    providerId = practice.id;
    expect(practice).toMatchObject({ provider: 'practice', mode: 'mock', keyEnding: null, practice: true });
    expect((await owner.post(`/v1/channels/rcs/setup/${brand}/test`).expect(200)).body).toMatchObject({ status: 'connected', testCode: null });
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'channel_provider' AND record_id = $2 ORDER BY occurred_at, seq`, [DESERT_BLOOM_ID, providerId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'test', 'update', 'test']);
  });

  it('a rich card through the guard: blocked without RCS consent, sent with it, held outside the promotional window', async () => {
    const service = app.get(RcsService);
    const blocked = await service.sendTest(company(), { brandId: brand, contactId: reachable, category: 'promotional', content: card }, 'en', MORNING);
    expect(blocked).toMatchObject({ status: 'blocked', failure: expect.stringContaining('consent_missing') });
    await consent(reachable);
    const late = await service.sendTest(company(), { brandId: brand, contactId: reachable, category: 'promotional', content: card }, 'en', EVENING);
    expect(late.status).toBe('blocked');
    expect(late.failure).toMatch(/outside_promotional_window/);
    const sent = await service.sendTest(company(), { brandId: brand, contactId: reachable, category: 'promotional', content: card }, 'en', MORNING);
    expect(sent).toMatchObject({ status: 'sent', channel: 'rcs', content: { kind: 'card', title: 'Weekend offer', buttons: [{ type: 'url' }, { type: 'reply' }] } });
    expect((sent.compliance as { governor?: { decision: string } }).governor?.decision).toBe('allow');
    await owner.post('/v1/channels/rcs/send-test').send({ brandId: brand, contactId: reachable, content: { kind: 'card', text: 'x', buttons: [1, 2, 3, 4, 5] } }).expect(400);
    const recent = (await owner.get(`/v1/channels/rcs/messages?brandId=${brand}`).expect(200)).body.items;
    expect(recent.map((item: { status: string }) => item.status)).toEqual(['sent', 'blocked', 'blocked']);
  });

  it('signed webhooks, once each: delivered, read, then a STOP reply withdraws RCS consent; the timeline and event log follow', async () => {
    const message = (await owner.get(`/v1/channels/rcs/messages?brandId=${brand}`).expect(200)).body.items.find((item: { status: string }) => item.status === 'sent');
    const row = (await asAdmin((admin) => admin.query<ProviderRow>('SELECT * FROM channels.providers WHERE id = $1', [providerId]))).rows[0]!;
    const secret = app.get(ChannelProvidersService).webhookSecretOf(row);
    const providerMessageId = (await asAdmin((admin) => admin.query('SELECT provider_message_id FROM channels.messages WHERE id = $1', [message.id]))).rows[0].provider_message_id;
    const post = (body: { body: string; signature: string }) => request(app.getHttpServer()).post(`/v1/channels/webhooks/${providerId}`).set('Content-Type', 'application/json').set('X-Goog-Signature', body.signature).send(body.body);
    const delivered = webhookBody({ eventType: 'DELIVERED', eventId: `ev-${randomUUID()}`, messageId: providerMessageId }, secret);
    expect((await post(delivered).expect(200)).body).toMatchObject({ received: 1, applied: 1 });
    expect((await post(delivered).expect(200)).body).toMatchObject({ received: 1, applied: 0 });
    await post({ ...delivered, signature: 'bad' }).expect(401);
    await post(webhookBody({ eventType: 'READ', eventId: `ev-${randomUUID()}`, messageId: providerMessageId }, secret)).expect(200);
    const phone = (await asAdmin((admin) => admin.query('SELECT phone FROM contacts.contacts WHERE id = $1', [reachable]))).rows[0].phone;
    await post(webhookBody({ senderPhoneNumber: phone, messageId: `user-${randomUUID()}`, text: 'STOP' }, secret)).expect(200);
    const after = (await asAdmin((admin) => admin.query('SELECT status, details FROM channels.messages WHERE id = $1', [message.id]))).rows[0];
    expect(after).toMatchObject({ status: 'replied', details: { reply: 'STOP' } });
    const latest = (await asAdmin((admin) => admin.query(`SELECT status, source FROM contacts.consent_records WHERE contact_id = $1 AND purpose = 'rcs' ORDER BY recorded_at DESC, occurred_at DESC LIMIT 1`, [reachable]))).rows[0];
    expect(latest).toEqual({ status: 'withdrawn', source: 'stop_keyword' });
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type FROM contacts.events WHERE contact_id = $1 AND channel = 'rcs' AND type LIKE 'message_%' ORDER BY seq`, [reachable]))).rows.map((item) => item.type);
    expect(timeline).toEqual(['message_sent', 'message_delivered', 'message_read', 'message_replied']);
    const logged = (await asAdmin((admin) => admin.query(`SELECT name FROM eventlog.events WHERE tenant_id = $1 AND contact_id = $2 AND name LIKE 'rcs.%' ORDER BY seq`, [DESERT_BLOOM_ID, reachable]))).rows.map((item) => item.name);
    expect(logged).toEqual(['rcs.sent', 'rcs.delivered', 'rcs.read', 'rcs.replied']);
    // Google's verification call is answered with its secret.
    const verify = await request(app.getHttpServer()).post(`/v1/channels/webhooks/${providerId}`).set('Content-Type', 'application/json').send(JSON.stringify({ clientToken: secret, secret: 'verify-me' })).expect(200);
    expect(verify.body.secret).toBe('verify-me');
  });

  it('a number that cannot get RCS is not sent (rcs_not_capable) and asks for the fallback rule; practice simulate', async () => {
    await owner.post('/v1/sending/fallback').send({ brandId: brand, position: 1, fromChannel: 'rcs', toChannel: 'sms', onFailed: true, onUnreachable: true }).expect(201);
    await consent(unreachable);
    const failed = await app.get(RcsService).sendTest(company(), { brandId: brand, contactId: unreachable, category: 'transactional', content: { kind: 'text', text: 'Your order is ready' } }, 'en', MORNING);
    expect(failed).toMatchObject({ status: 'failed', failure: 'rcs_not_capable' });
    const job = (await asAdmin((admin) => admin.query(`SELECT type FROM platform.jobs WHERE idempotency_key = $1`, [`fallback:${failed.id}`]))).rows[0];
    expect(job).toEqual({ type: 'channels.fallback' });
    // Practice: simulate on a sent message; never on a blocked one.
    const service = app.get(RcsService);
    const another = await service.sendTest(company(), { brandId: brand, contactId: unreachable, category: 'transactional', content: { kind: 'text', text: 'Order shipped' } }, 'en', MORNING);
    expect(another.status).toBe('failed');
    const blocked = (await owner.get(`/v1/channels/rcs/messages?brandId=${brand}`).expect(200)).body.items.find((item: { status: string }) => item.status === 'blocked');
    await owner.post(`/v1/channels/messages/${blocked.id}/simulate`).send({ event: 'delivered' }).expect(409);
    await owner.post(`/v1/channels/messages/${failed.id}/simulate`).send({ event: 'nonsense' }).expect(400);
  });
});
