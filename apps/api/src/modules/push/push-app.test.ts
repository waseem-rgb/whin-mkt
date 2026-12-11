// M20-04: app push beside web push — FCM service account and APNs key saved sealed and tested in
// practice mode; the SDK's registerPushToken (public SDK endpoint, write key) links a device's token
// to an identified person only with push consent, once per device; a push to Android and iOS goes
// through the Compliance guard and the Send Governor to the practice provider; the app's "opened"
// report writes push.opened on the timeline and in the event log. Works on a brand of its own.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { type DefaultPushDelivery, PUSH_DELIVERY } from './push-delivery.js';
import { PushDispatcher } from './push-dispatcher.js';
import { PushSendsService } from './push-sends.service.js';

const NOON = new Date('2027-03-10T06:30:00Z');
const consentAll = { consent: { analytics: true, marketing: true } };
const unique = () => Math.random().toString(36).slice(2, 8);

describe('M20-04 app push (FCM and APNs)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let ownerId: string;
  let key: string;
  const brand = randomUUID();
  const bare = randomUUID();
  const userId = `app-${unique()}`;
  const email = `app.push.${unique()}@example.test`;
  let contactId: string;

  const pub = (path: string, body: unknown, bearer = key) =>
    request(app.getHttpServer()).post(`/v1/public/cdp/${path}`).set('Authorization', `Bearer ${bearer}`).send(JSON.stringify(body));
  const company = (): CompanyContext => ({ tenantId: DESERT_BLOOM_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    ownerId = (await asAdmin((admin) => admin.query(`SELECT id FROM identity.users WHERE email = $1`, [DESERT_OWNER]))).rows[0].id;
    await asAdmin((admin) =>
      admin.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $3, $4), ($2, $3, $5)`, [brand, bare, DESERT_BLOOM_ID, `App push ${brand.slice(0, 6)}`, `No keys ${bare.slice(0, 6)}`]),
    );
    key = (await owner.post('/v1/cdp/sources').send({ name: `Desert app ${unique()}`, platform: 'server', brandId: brand }).expect(201)).body.key;
    await pub('events', { type: 'identify', userId, traits: { email, firstName: 'Noura' }, context: consentAll }).expect(200);
    contactId = (await asAdmin((admin) => admin.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [DESERT_BLOOM_ID, email]))).rows[0].id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin((admin) => admin.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[brand, bare]]));
    await app?.close();
  });

  it('Settings: the Firebase service account and the Apple key are sealed (last 4 shown) and tested in practice mode; audited', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const p8 = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
    const account = JSON.stringify({ type: 'service_account', project_id: 'desert-app', private_key: rsa.privateKey, client_email: 'whin@desert-app.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token' });
    expect((await owner.put(`/v1/push/settings/${brand}`).send({ fcm: { serviceAccount: '{"type":"service_account"}' } }).expect(400)).body.error.fields[0].field).toBe('fcm.serviceAccount');
    await owner.put(`/v1/push/settings/${brand}`).send({ apns: { keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'com.desert.app', key: rsa.privateKey } }).expect(400);
    await owner.post(`/v1/push/settings/${brand}/vapid`).send({ subject: 'mailto:push@desert.example' }).expect(200);
    const saved = (await owner.put(`/v1/push/settings/${brand}`).send({ fcm: { serviceAccount: account }, apns: { keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'com.desert.app', key: p8, environment: 'sandbox' } }).expect(200)).body;
    expect(saved.fcm).toMatchObject({ projectId: 'desert-app', clientEmail: 'whin@desert-app.iam.gserviceaccount.com', keyEnding: expect.stringMatching(/^.{4}$/) });
    expect(saved.apns).toMatchObject({ environment: 'sandbox', keyEnding: expect.stringMatching(/^.{4}$/) });
    expect(JSON.stringify(saved)).not.toContain(rsa.privateKey.slice(40, 80));
    expect(JSON.stringify(saved)).not.toContain(p8.slice(40, 80));
    expect((await owner.post(`/v1/push/settings/${brand}/test`).send({ platform: 'android' }).expect(200)).body).toEqual({ platform: 'android', ok: true, mode: 'practice', code: null });
    expect((await owner.post(`/v1/push/settings/${brand}/test`).send({ platform: 'ios' }).expect(200)).body).toEqual({ platform: 'ios', ok: true, mode: 'practice', code: null });
    expect((await owner.post(`/v1/push/settings/${bare}/test`).send({ platform: 'ios' }).expect(200)).body).toMatchObject({ ok: false, code: 'push_keys_missing' });
    await owner.post(`/v1/push/settings/${brand}/test`).send({ platform: 'windows' }).expect(400);
    const audit = (await asAdmin((admin) => admin.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'push_settings' AND action = 'test' ORDER BY occurred_at DESC, seq DESC LIMIT 3`, [DESERT_BLOOM_ID]))).rows;
    expect(audit.map((entry) => entry.after.platform).sort()).toEqual(['android', 'ios', 'ios']);
  });

  it('registerPushToken: only an identified person, only with push consent, one token per device', async () => {
    const androidToken = `fcm-${unique()}:APA91b${unique()}${unique()}`;
    expect((await pub('push-token', { token: androidToken, platform: 'android', userId, deviceId: 'pixel-1' }).expect(400)).body.error.fields[0].field).toBe('consent.push');
    await pub('push-token', { token: 'short', platform: 'android', userId, consent: { push: true } }).expect(400);
    await pub('push-token', { token: androidToken, platform: 'android', userId, consent: { push: true } }, 'whcdp_' + 'x'.repeat(43)).expect(401);
    expect((await pub('push-token', { token: androidToken, platform: 'android', userId: 'nobody-known', consent: { push: true } }).expect(200)).body).toEqual({ registered: false, reason: 'not_identified' });
    const first = (await pub('push-token', { token: androidToken, platform: 'android', userId, deviceId: 'pixel-1', consent: { push: true } }).expect(200)).body;
    expect(first).toMatchObject({ registered: true, platform: 'android' });
    // Again: the same row, no second consent record.
    expect((await pub('push-token', { token: androidToken, platform: 'android', userId, deviceId: 'pixel-1', consent: { push: true } }).expect(200)).body.subscriptionId).toBe(first.subscriptionId);
    const newer = `fcm-${unique()}:APA91b${unique()}${unique()}`;
    await pub('push-token', { token: newer, platform: 'android', userId, deviceId: 'pixel-1', consent: { push: true } }).expect(200);
    await pub('push-token', { token: 'ab'.repeat(32), platform: 'ios', userId, deviceId: 'iphone-1', consent: { push: true }, language: 'ar' }).expect(200);
    const rows = (await asAdmin((admin) => admin.query(`SELECT platform, endpoint, status FROM push.subscriptions WHERE brand_id = $1 ORDER BY subscribed_at`, [brand]))).rows;
    expect(rows).toEqual([
      { platform: 'android', endpoint: `fcm:${androidToken}`, status: 'expired' },
      { platform: 'android', endpoint: `fcm:${newer}`, status: 'active' },
      { platform: 'ios', endpoint: `apns:${'ab'.repeat(32)}`, status: 'active' },
    ]);
    const consent = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM contacts.consent_records WHERE contact_id = $1 AND purpose = 'push' AND source = 'push_prompt' AND status = 'given'`, [contactId]))).rows[0].n;
    expect(consent).toBe(3);
  });

  it('a push goes to the Android and iOS devices through the guard (practice provider); "opened" writes push.opened once', async () => {
    const list = (await owner.post('/v1/lists').send({ name: `App push ${unique()}`, brandId: brand }).expect(201)).body.id as string;
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [contactId] }).expect(200);
    const draft = (await owner.post('/v1/push/sends').send({ brandId: brand, name: `App ${unique()}`, title: 'Order update', body: 'Your order is ready', segmentId: list, category: 'transactional' }).expect(201)).body;
    await app.get(PushSendsService).schedule(company(), draft.id, { when: 'now', timeZone: 'Asia/Dubai' }, 'en', NOON);
    expect(await app.get(PushDispatcher).runCompany(DESERT_BLOOM_ID, { now: new Date(NOON.getTime() + 1000), only: [draft.id] })).toBe(2);
    const captured = (app.get(PUSH_DELIVERY) as DefaultPushDelivery).captured.filter((item) => item.message.tag === draft.id);
    expect(captured.map((item) => item.target.platform).sort()).toEqual(['android', 'ios']);
    const deliveries = (await asAdmin((admin) => admin.query(`SELECT id, status, compliance FROM push.deliveries WHERE send_id = $1`, [draft.id]))).rows;
    expect(deliveries.every((row) => row.status === 'sent' && row.compliance?.decision === 'allow')).toBe(true);
    // One person, two devices: one touch for the Send Governor.
    expect((await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM channels.governor_ledger WHERE ref = $1 AND decision = 'allow'`, [`push:${draft.id}:${contactId}`]))).rows[0].n).toBe(1);
    const target = deliveries[0].id as string;
    expect((await pub('push-opened', { deliveryId: target }).expect(200)).body).toEqual({ opened: true });
    expect((await pub('push-opened', { deliveryId: target }).expect(200)).body).toEqual({ opened: false });
    await pub('push-opened', { deliveryId: 'nope' }).expect(400);
    const timeline = (await asAdmin((admin) => admin.query(`SELECT type, channel FROM contacts.events WHERE contact_id = $1 AND type = 'message_opened'`, [contactId]))).rows;
    expect(timeline).toEqual([{ type: 'message_opened', channel: 'push' }]);
    // Simulated opened (practice) for the other device.
    expect((await owner.post(`/v1/push/sends/${draft.id}/simulate`).send({ event: 'opened' }).expect(200)).body.changed).toBe(1);
    let logged = 0;
    for (let round = 0; round < 40 && logged < 2; round += 1) {
      logged = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM eventlog.events WHERE tenant_id = $1 AND name = 'push.opened' AND contact_id = $2`, [DESERT_BLOOM_ID, contactId]))).rows[0].n;
      if (logged < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(logged).toBe(2);
  });

  it('fix round 1: a person’s devices claimed in two batches of the same push both get it, as one touch (no governor_duplicate)', async () => {
    const list = (await owner.post('/v1/lists').send({ name: `App push batches ${unique()}`, brandId: brand }).expect(201)).body.id as string;
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [contactId] }).expect(200);
    const draft = (await owner.post('/v1/push/sends').send({ brandId: brand, name: `Batches ${unique()}`, title: 'Order update', body: 'Your order is on its way', segmentId: list, category: 'transactional' }).expect(201)).body;
    const later = new Date(NOON.getTime() + 2 * 86_400_000);
    await app.get(PushSendsService).schedule(company(), draft.id, { when: 'now', timeZone: 'Asia/Dubai' }, 'en', later);
    const dispatcher = app.get(PushDispatcher);
    // The deliveries are listed (the dispatcher's first step); one device is then held back so it is claimed in a later batch.
    const row = (await asAdmin((admin) => admin.query(`SELECT * FROM push.sends WHERE id = $1`, [draft.id]))).rows[0];
    await (dispatcher as unknown as { start: (tenantId: string, row: unknown, now: Date) => Promise<void> }).start(DESERT_BLOOM_ID, row, later);
    const listed = (await asAdmin((admin) => admin.query(`SELECT d.id FROM push.deliveries d JOIN push.subscriptions s ON s.id = d.subscription_id WHERE d.send_id = $1 ORDER BY s.platform`, [draft.id]))).rows;
    expect(listed).toHaveLength(2);
    await asAdmin((admin) => admin.query(`UPDATE push.deliveries SET due_at = $2 WHERE id = $1`, [listed[1].id, new Date(later.getTime() + 60_000)]));
    expect(await dispatcher.runCompany(DESERT_BLOOM_ID, { now: new Date(later.getTime() + 1000), only: [draft.id] })).toBe(1);
    expect(await dispatcher.runCompany(DESERT_BLOOM_ID, { now: new Date(later.getTime() + 120_000), only: [draft.id] })).toBe(1);
    const statuses = (await asAdmin((admin) => admin.query(`SELECT status, reason FROM push.deliveries WHERE send_id = $1`, [draft.id]))).rows;
    expect(statuses).toEqual([
      { status: 'sent', reason: null },
      { status: 'sent', reason: null },
    ]);
    expect((await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM channels.governor_ledger WHERE ref = $1 AND decision = 'allow'`, [`push:${draft.id}:${contactId}`]))).rows[0].n).toBe(1);
  });
});
