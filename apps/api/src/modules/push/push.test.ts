// M07-07: push notifications through the API — Settings › Channels › Push (VAPID keys made with Node
// crypto, the private key never returned; FCM / APNs keys sealed, last 4 shown), the public subscribe
// prompt (consent first, recorded in the consent ledger; unsubscribing withdraws it), a push to a
// list now or at a time in a time zone through the Compliance guard, the dispatcher with an injected
// clock (only this file's pushes), the mock push service (a gone subscription expires), simulated
// delivered / clicked, the tracked click, stats and CSV, roles and company isolation. Works on Lotus
// Kids (the samples set up Lotus Home); every row this file makes is removed afterwards.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { b64u, generateVapidKeys } from './push-crypto.js';
import { type DefaultPushDelivery, PUSH_DELIVERY } from './push-delivery.js';
import { PushDispatcher } from './push-dispatcher.js';
import { PushPublicService } from './push-public.service.js';
import { PushSendsService } from './push-sends.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
// A fixed clock (a weekday, 12:00 in India): never the time of day the tests run.
const NOON_IST = new Date('2027-03-10T06:30:00Z');

describe('Push notifications (M07-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let kids: string;
  let ownerId: string;
  let siteKey: string;
  const sends: string[] = [];
  const lists: string[] = [];
  const emails: string[] = [];
  /** Lotus Home subscriptions this file makes (the sample site key's brand), removed afterwards. */
  const homeEndpoints: string[] = [];
  const HOME_SITE_KEY = 'pk_lotushome_sample_0001';
  const homeContacts: string[] = [];
  const KAVYA = 'c0c00000-0000-4000-8000-200000000016';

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
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    ownerId = (await asAdmin((client) => client.query(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_OWNER]))).rows[0].id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM push.deliveries WHERE send_id = ANY($1::uuid[])', [sends]);
      await client.query('DELETE FROM push.sends WHERE id = ANY($1::uuid[])', [sends]);
      await client.query('DELETE FROM push.signups WHERE brand_id = $1 OR endpoint = ANY($2::text[])', [kids, homeEndpoints]);
      // The contact this file made in Lotus Home (the consent ledger cannot be deleted): archived, so no Lotus Home count changes.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [homeContacts]);
      await client.query('DELETE FROM push.subscriptions WHERE brand_id = $1 OR endpoint = ANY($2::text[])', [kids, homeEndpoints]);
      await client.query('DELETE FROM push.settings WHERE brand_id = $1', [kids]);
      await client.query('DELETE FROM segments.list_members WHERE list_id = ANY($1::uuid[])', [lists]);
      await client.query('DELETE FROM segments.segments WHERE id = ANY($1::uuid[])', [lists]);
    });
    await app.close();
  });

  const lotusOwner = (): CompanyContext => ({ tenantId: LOTUS_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });

  /** A browser's subscription (a real P-256 point and auth secret; a mock push service address). */
  function browser(host = 'push.mock.example') {
    return { endpoint: `https://${host}/test/${unique()}${unique()}`, keys: { p256dh: generateVapidKeys().publicKey, auth: b64u(randomBytes(16)) } };
  }

  function subscribe(email: string, subscription = browser(), language = 'en') {
    emails.push(email);
    return request(app.getHttpServer()).post(`/v1/public/push/${siteKey}/subscribe`).set('Origin', ORIGIN).send({ email, language, consent: true, subscription, page: 'https://lotus-kids.example/' });
  }

  /** The token in the last push confirmation email to this address (MF-2, double opt-in). */
  function confirmToken(email: string): string {
    const token = /\/push-subscribe\/confirm\/([A-Za-z0-9_.-]+)/.exec(mailer.lastTo(email)?.text ?? '')?.[1];
    if (!token) throw new Error(`No push confirmation was sent to ${email}`);
    return token;
  }

  function confirm(token: string) {
    return request(app.getHttpServer()).post(`/v1/public/push-confirm/${token}`).set('Origin', ORIGIN);
  }

  /** Subscribe and confirm by the emailed link (what a real person does). */
  async function subscribed(email: string, subscription = browser(), language = 'en') {
    expect((await subscribe(email, subscription, language).expect(201)).body).toMatchObject({ subscribed: false, pending: true });
    return confirm(confirmToken(email)).expect(200);
  }

  async function contactOf(email: string): Promise<string> {
    return (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, email]))).rows[0]!.id;
  }

  it('Settings › Channels › Push: VAPID keys made here (the private key never leaves), FCM / APNs keys sealed with only the last 4 shown', async () => {
    await viewer.post(`/v1/push/settings/${kids}/vapid`).send({ subject: 'mailto:push@lotus-kids.example' }).expect(403);
    await marketer.post(`/v1/push/settings/${kids}/vapid`).send({ subject: 'mailto:push@lotus-kids.example' }).expect(403);
    await owner.post(`/v1/push/settings/${kids}/vapid`).send({ subject: 'not a subject' }).expect(400);
    const made = (await owner.post(`/v1/push/settings/${kids}/vapid`).send({ subject: 'mailto:push@lotus-kids.example' }).expect(200)).body;
    expect(made).toMatchObject({ configured: true, mode: 'mock', liveAllowed: false, web: { publicKey: expect.stringMatching(/^[A-Za-z0-9_-]{87}$/), subject: 'mailto:push@lotus-kids.example' } });
    expect(made.subscribeUrl).toContain(`/push-subscribe/${made.siteKey}`);
    siteKey = made.siteKey;
    const stored = (await asAdmin((client) => client.query(`SELECT vapid_private_encrypted FROM push.settings WHERE brand_id = $1`, [kids]))).rows[0];
    expect(stored.vapid_private_encrypted).toEqual(expect.any(String));
    // M20-04: FCM takes the service-account JSON (HTTP v1); APNs a real EC .p8 key (made here).
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const fcmKey = JSON.stringify({ type: 'service_account', project_id: 'lotus-kids-app', private_key: rsa.privateKey, client_email: 'push@lotus-kids-app.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token' });
    const pem = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
    const pemEnding = pem.replace(/-----END PRIVATE KEY-----\s*$/, '').trim().slice(-4);
    const saved = (
      await owner
        .put(`/v1/push/settings/${kids}`)
        .send({ fcm: { projectId: 'lotus-kids-app', serviceAccount: fcmKey }, apns: { keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'example.lotus.kids', key: pem }, prompt: { en: { title: 'Kids offers?' } } })
        .expect(200)
    ).body;
    expect(saved.fcm).toEqual({ projectId: 'lotus-kids-app', keyEnding: expect.stringMatching(/^.{4}$/), clientEmail: 'push@lotus-kids-app.iam.gserviceaccount.com' });
    expect(saved.apns).toMatchObject({ keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'example.lotus.kids', keyEnding: pemEnding, environment: 'production' });
    // Nothing secret comes back, anywhere.
    const listed = JSON.stringify((await viewer.get('/v1/push/settings').expect(200)).body);
    for (const secret of [fcmKey, rsa.privateKey.slice(40, 80), pem.slice(40, 80), 'vapid_private', stored.vapid_private_encrypted]) expect(listed).not.toContain(secret);
    expect(JSON.stringify(saved)).not.toContain(fcmKey);
    // Audited without the keys.
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'push_settings' AND tenant_id = $1 ORDER BY occurred_at DESC, seq DESC LIMIT 2`, [LOTUS_ID])).rows);
    expect(audit.map((entry) => entry.action)).toEqual(['update', 'create']);
    expect(JSON.stringify(audit)).not.toContain(fcmKey);
    // Agency: not their brand; another company: not theirs.
    await agency.put(`/v1/push/settings/${kids}`).send({ mode: 'mock' }).expect(403);
    await desert.put(`/v1/push/settings/${kids}`).send({ mode: 'mock' }).expect(404);
  }, 60_000);

  it('the subscribe prompt: asks first, records push consent in the ledger with proof; unsubscribing withdraws it', async () => {
    const prompt = (await request(app.getHttpServer()).get(`/v1/public/push/${siteKey}`).query({ lang: 'ar' }).expect(200)).body;
    expect(prompt).toMatchObject({ brand: 'Lotus Kids', language: 'ar', vapidPublicKey: expect.any(String), title: expect.stringMatching(/[؀-ۿ]/) });
    expect((await request(app.getHttpServer()).get(`/v1/public/push/${siteKey}`).expect(200)).body.title).toBe('Kids offers?');
    await request(app.getHttpServer()).get('/v1/public/push/pk_nope_nope_nope_nope_0').expect(404);

    const email = `push-${unique()}@example.test`;
    // Without consent: nothing is stored.
    emails.push(email);
    await request(app.getHttpServer()).post(`/v1/public/push/${siteKey}/subscribe`).set('Origin', ORIGIN).send({ email, consent: false, subscription: browser() }).expect(400);
    await request(app.getHttpServer()).post(`/v1/public/push/${siteKey}/subscribe`).set('Origin', ORIGIN).send({ email, consent: true, subscription: { endpoint: 'http://insecure.example/x', keys: { p256dh: 'x', auth: 'y' } } }).expect(400);
    const device = browser();
    expect((await subscribe(email, device).expect(201)).body).toEqual({ subscribed: false, pending: true, brand: 'Lotus Kids' });
    // MF-2: nothing about anyone changes until the emailed link is confirmed.
    expect((await asAdmin((client) => client.query(`SELECT 1 FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, email]))).rowCount).toBe(0);
    expect((await asAdmin((client) => client.query(`SELECT 1 FROM push.subscriptions WHERE endpoint = $1`, [device.endpoint]))).rowCount).toBe(0);
    const token = confirmToken(email);
    // A tampered token is refused; opening the page alone changes nothing (the page posts on "Confirm").
    await confirm(`${token.slice(0, -2)}xx`).expect(404);
    expect((await confirm(token).expect(200)).body).toEqual({ confirmed: true, brand: 'Lotus Kids' });
    await confirm(token).expect(404);
    const contactId = await contactOf(email);
    const ledger = async () => (await asAdmin((client) => client.query<{ status: string; source: string; proof: string }>(`SELECT status, source, proof FROM contacts.consent_records WHERE contact_id = $1 AND purpose = 'push' ORDER BY occurred_at, id`, [contactId]))).rows;
    expect(await ledger()).toEqual([expect.objectContaining({ status: 'given', source: 'push_double_opt_in', proof: expect.stringContaining('Kids offers?') })]);
    const subscription = (await asAdmin((client) => client.query(`SELECT status, consent_record_id FROM push.subscriptions WHERE endpoint = $1`, [device.endpoint]))).rows[0];
    expect(subscription).toMatchObject({ status: 'active', consent_record_id: expect.any(String) });

    // Unsubscribe: stopped and consent withdrawn; an unknown address gets the same answer.
    expect((await request(app.getHttpServer()).post(`/v1/public/push/${siteKey}/unsubscribe`).set('Origin', ORIGIN).send({ endpoint: device.endpoint }).expect(200)).body).toEqual({ unsubscribed: true });
    expect((await request(app.getHttpServer()).post(`/v1/public/push/${siteKey}/unsubscribe`).set('Origin', ORIGIN).send({ endpoint: 'https://push.mock.example/unknown' }).expect(200)).body).toEqual({ unsubscribed: true });
    expect((await ledger()).map((row) => row.status)).toEqual(['given', 'withdrawn']);
    expect((await asAdmin((client) => client.query(`SELECT status FROM push.subscriptions WHERE endpoint = $1`, [device.endpoint]))).rows[0].status).toBe('unsubscribed');
    // Subscribing again (and confirming) gives consent again.
    await subscribed(email, device);
    expect((await ledger()).map((row) => row.status)).toEqual(['given', 'withdrawn', 'given']);
  }, 60_000);

  it('a push to a list through the guard, now (injected clock): the dispatcher sends to consented subscribers, a gone one expires; stats, simulate, click, CSV', async () => {
    const people = [`push-a-${unique()}@example.test`, `push-b-${unique()}@example.test`, `push-c-${unique()}@example.test`];
    await subscribed(people[0]!);
    await subscribed(people[1]!);
    await subscribed(people[2]!, browser('gone.push.mock.example'));
    const ids = await Promise.all(people.map(contactOf));
    const list = (await owner.post('/v1/lists').send({ name: `Push test ${unique()}`, brandId: kids }).expect(201)).body.id as string;
    lists.push(list);
    // A fourth person in the list without a subscription.
    const none = (await owner.post('/v1/contacts').send({ firstName: `NoPush${unique()}`, email: `nopush-${unique()}@example.test`, brandIds: [kids], language: 'en' }).expect(201)).body.id;
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [...ids, none] }).expect(200);

    const options = (await marketer.get('/v1/push/send-options').expect(200)).body;
    expect(options.brands.find((brand: { id: string }) => brand.id === kids)).toMatchObject({ configured: true, subscribers: expect.any(Number) });
    await viewer.post('/v1/push/sends').send({}).expect(403);
    await marketer.post('/v1/push/sends').send({ brandId: kids, name: 'x', title: 'x'.repeat(66), body: 'y', segmentId: list }).expect(400);
    const draft = (await marketer.post('/v1/push/sends').send({ brandId: kids, name: `Spring sale ${unique()}`, title: 'Spring sale', body: 'New school bags, 15% off.', link: 'https://lotus-kids.example/spring', segmentId: list }).expect(201)).body;
    sends.push(draft.id);
    expect(draft).toMatchObject({ status: 'draft', configured: true, breakdown: { members: 4, subscribers: 3, notSubscribed: 1 } });

    const service = app.get(PushSendsService);
    const scheduled = await service.schedule(lotusOwner(), draft.id, { when: 'now', timeZone: 'Asia/Kolkata' }, 'en', NOON_IST);
    expect(scheduled).toMatchObject({ status: 'scheduled', scheduledAt: NOON_IST.toISOString(), timeZone: 'Asia/Kolkata' });
    const dispatcher = app.get(PushDispatcher);
    const sent = await dispatcher.runCompany(LOTUS_ID, { now: new Date(NOON_IST.getTime() + 1000), only: [draft.id] });
    expect(sent).toBe(2);
    const report = (await marketer.get(`/v1/push/sends/${draft.id}`).expect(200)).body;
    expect(report).toMatchObject({ status: 'sent', stats: expect.objectContaining({ total: 3, sent: 2, failed: 1 }) });
    const deliveries = (await marketer.get(`/v1/push/sends/${draft.id}/deliveries`).expect(200)).body.items as { id: string; status: string; reason: string | null }[];
    expect(deliveries.find((item) => item.status === 'failed')?.reason).toBe('subscription_gone');
    expect((await asAdmin((client) => client.query(`SELECT s.status FROM push.subscriptions s JOIN contacts.contacts c ON c.id = s.contact_id WHERE c.email = $1`, [people[2]]))).rows[0].status).toBe('expired');
    // The mock push service got the words and a tracked link.
    const captured = (app.get(PUSH_DELIVERY) as DefaultPushDelivery).captured.filter((item) => item.message.tag === draft.id);
    expect(captured).toHaveLength(2);
    expect(captured[0]!.message).toMatchObject({ title: 'Spring sale', body: 'New school bags, 15% off.', url: expect.stringContaining('/r/') });

    // Simulated delivered, then a click through the real click path (the push's own link, no open redirect).
    expect((await marketer.post(`/v1/push/sends/${draft.id}/simulate`).send({ event: 'delivered' }).expect(200)).body.changed).toBe(2);
    const token = captured[0]!.message.url!.split('/r/')[1]!;
    const click = (await request(app.getHttpServer()).get(`/v1/public/email/click/${token}`).expect(200)).body;
    expect(click.url).toMatch(/^https:\/\/lotus-kids\.example\/spring/);
    expect((await marketer.post(`/v1/push/sends/${draft.id}/simulate`).send({ event: 'clicked' }).expect(200)).body.changed).toBe(1);
    const after = (await marketer.get(`/v1/push/sends/${draft.id}`).expect(200)).body;
    expect(after.stats).toMatchObject({ delivered: 2, clicked: 2, deliveryRate: expect.any(String), clickRate: expect.any(String) });
    await viewer.post(`/v1/push/sends/${draft.id}/simulate`).send({ event: 'clicked' }).expect(403);

    // CSV: Viewer may export (masked).
    const csv = (await viewer.get(`/v1/push/sends/${draft.id}/report.csv`).expect(200)).text;
    expect(csv.split('\r\n')[0]).toBe('contact,platform,status,reason,due_at,moved_to_window,sent_at,delivered_at,clicked_at');
    expect(csv).toContain('subscription_gone');
    expect(csv).not.toContain(people[0]);
    // A sent push cannot be changed or cancelled.
    await marketer.patch(`/v1/push/sends/${draft.id}`).send({ name: 'x' }).expect(409);
    await marketer.post(`/v1/push/sends/${draft.id}/cancel`).expect(409);
  }, 90_000);

  it('scheduled for later in a time zone; nothing goes before its time; cancel stops it; no subscribers is refused', async () => {
    const email = `push-later-${unique()}@example.test`;
    await subscribed(email);
    const list = (await owner.post('/v1/lists').send({ name: `Push later ${unique()}`, brandId: kids }).expect(201)).body.id as string;
    lists.push(list);
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [await contactOf(email)] }).expect(200);
    const draft = (await marketer.post('/v1/push/sends').send({ brandId: kids, name: `Later ${unique()}`, title: 'Weekend', body: 'Weekend offers', segmentId: list, category: 'promotional' }).expect(201)).body;
    sends.push(draft.id);
    const service = app.get(PushSendsService);
    const scheduled = await service.schedule(lotusOwner(), draft.id, { when: 'later', at: '2027-03-11T12:00', timeZone: 'Asia/Kolkata' }, 'en', NOON_IST);
    expect(scheduled).toMatchObject({ status: 'scheduled', scheduledAt: '2027-03-11T06:30:00.000Z', timeZone: 'Asia/Kolkata' });
    await expect(service.schedule(lotusOwner(), draft.id, { when: 'now' }, 'en', NOON_IST)).rejects.toMatchObject({ code: 'email_send_not_draft' });
    expect(await app.get(PushDispatcher).runCompany(LOTUS_ID, { now: NOON_IST, only: [draft.id] })).toBe(0);
    expect((await marketer.post(`/v1/push/sends/${draft.id}/cancel`).expect(200)).body.status).toBe('cancelled');
    expect(await app.get(PushDispatcher).runCompany(LOTUS_ID, { now: new Date('2027-03-11T07:00:00Z'), only: [draft.id] })).toBe(0);

    // A list with nobody subscribed.
    const empty = (await owner.post('/v1/lists').send({ name: `Push empty ${unique()}`, brandId: kids }).expect(201)).body.id as string;
    lists.push(empty);
    const nobody = (await marketer.post('/v1/push/sends').send({ brandId: kids, name: `Empty ${unique()}`, title: 'x', body: 'y', segmentId: empty }).expect(201)).body;
    sends.push(nobody.id);
    await expect(service.schedule(lotusOwner(), nobody.id, { when: 'now' }, 'en', NOON_IST)).rejects.toMatchObject({ code: 'push_no_subscribers' });
  }, 60_000);

  it('MF-2: an email typed on a public sign-up page changes nobody until it is confirmed (the Kavya repro); confirming adds the brand with an audit entry', async () => {
    const kavya = async () => (await asAdmin((client) => client.query<{ email: string; brand_ids: string[] }>('SELECT email, brand_ids FROM contacts.contacts WHERE id = $1', [KAVYA]))).rows[0]!;
    const before = await kavya();
    const consents = async (id: string) => (await asAdmin((client) => client.query<{ status: string; source: string }>(`SELECT status, source FROM contacts.consent_records WHERE contact_id = $1 AND purpose = 'push' ORDER BY occurred_at, id`, [id]))).rows;
    const ledgerBefore = await consents(KAVYA);
    const device = browser();
    homeEndpoints.push(device.endpoint);
    const answer = await request(app.getHttpServer()).post(`/v1/public/push/${HOME_SITE_KEY}/subscribe`).set('Origin', ORIGIN).send({ email: before.email, language: 'en', consent: true, subscription: device }).expect(201);
    expect(answer.body).toEqual({ subscribed: false, pending: true, brand: 'Lotus Home' });
    // No brand added, no consent, no subscription; Agency (Lotus Home only) still cannot see her.
    expect((await kavya()).brand_ids).toEqual(before.brand_ids);
    expect(await consents(KAVYA)).toEqual(ledgerBefore);
    expect((await asAdmin((client) => client.query('SELECT 1 FROM push.subscriptions WHERE endpoint = $1', [device.endpoint]))).rowCount).toBe(0);
    await agency.get(`/v1/contacts/${KAVYA}`).expect(404);
    // The link went to the address typed (her own inbox), and only she can confirm it. Unsubscribing the device drops it.
    const token = confirmToken(before.email);
    await request(app.getHttpServer()).post(`/v1/public/push/${HOME_SITE_KEY}/unsubscribe`).set('Origin', ORIGIN).send({ endpoint: device.endpoint }).expect(200);
    await confirm(token).expect(404);
    expect((await kavya()).brand_ids).toEqual(before.brand_ids);

    // A contact of Lotus Kids only who confirms a Lotus Home sign-up: the brand is added, audited, consent recorded.
    const email = `push-brand-${unique()}@example.test`;
    const own = (await owner.post('/v1/contacts').send({ firstName: `Brand${unique()}`, email, brandIds: [kids], language: 'en' }).expect(201)).body.id as string;
    homeContacts.push(own);
    const second = browser();
    homeEndpoints.push(second.endpoint);
    await request(app.getHttpServer()).post(`/v1/public/push/${HOME_SITE_KEY}/subscribe`).set('Origin', ORIGIN).send({ email, language: 'en', consent: true, subscription: second }).expect(201);
    expect(await consents(own)).toEqual([]);
    expect((await confirm(confirmToken(email)).expect(200)).body).toEqual({ confirmed: true, brand: 'Lotus Home' });
    const home = (await asAdmin((client) => client.query<{ brand_id: string }>('SELECT brand_id FROM push.settings WHERE site_key = $1', [HOME_SITE_KEY]))).rows[0]!.brand_id;
    expect((await asAdmin((client) => client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [own]))).rows[0]!.brand_ids).toEqual([kids, home]);
    expect(await consents(own)).toEqual([{ status: 'given', source: 'push_double_opt_in' }]);
    const audit = (await asAdmin((client) => client.query<{ action: string; before: { brandIds: string }; after: { brandIds: string } }>(`SELECT action, before, after FROM audit.entries WHERE record_type = 'contact' AND record_id = $1 AND action = 'update'`, [own]))).rows;
    expect(audit).toEqual([expect.objectContaining({ before: expect.objectContaining({ brandIds: kids }), after: expect.objectContaining({ brandIds: `${kids}, ${home}` }) })]);
    // An address nobody has: still no contact until confirmed.
    const stranger = `push-new-${unique()}@example.test`;
    await subscribe(stranger).expect(201);
    expect((await asAdmin((client) => client.query('SELECT 1 FROM contacts.contacts WHERE tenant_id = $1 AND email = $2', [LOTUS_ID, stranger]))).rowCount).toBe(0);
    // Confirmation links expire after 24 hours (injected clock).
    const later = new Date(Date.now() + 25 * 3_600_000);
    await expect(app.get(PushPublicService).confirm(confirmToken(stranger), { ip: null, userAgent: null }, later)).rejects.toMatchObject({ code: 'push_confirm_invalid' });
  }, 60_000);

  it('CW-2: a subscription that stopped after the push was queued is skipped, never tried', async () => {
    const email = `push-stop-${unique()}@example.test`;
    const device = browser();
    await subscribed(email, device);
    const list = (await owner.post('/v1/lists').send({ name: `Push stop ${unique()}`, brandId: kids }).expect(201)).body.id as string;
    lists.push(list);
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [await contactOf(email)] }).expect(200);
    const draft = (await marketer.post('/v1/push/sends').send({ brandId: kids, name: `Stop ${unique()}`, title: 'Hello', body: 'News', segmentId: list, category: 'transactional' }).expect(201)).body;
    sends.push(draft.id);
    const service = app.get(PushSendsService);
    await service.schedule(lotusOwner(), draft.id, { when: 'later', at: '2027-03-11T12:00', timeZone: 'Asia/Kolkata' }, 'en', NOON_IST);
    const dispatcher = app.get(PushDispatcher);
    const start = new Date('2027-03-11T06:30:00Z');
    // The push starts and goes; then (test set-up) its delivery is queued again as if it had been
    // waiting, and the subscription expires in between ("Make new keys").
    expect(await dispatcher.runCompany(LOTUS_ID, { now: start, only: [draft.id] })).toBe(1);
    await asAdmin(async (client) => {
      await client.query(`UPDATE push.subscriptions SET status = 'expired' WHERE endpoint = $1`, [device.endpoint]);
      await client.query(`UPDATE push.deliveries SET status = 'queued', claimed_at = NULL, sent_at = NULL WHERE send_id = $1`, [draft.id]);
      await client.query(`UPDATE push.sends SET status = 'sending', finished_at = NULL WHERE id = $1`, [draft.id]);
    });
    const captured = () => (app.get(PUSH_DELIVERY) as DefaultPushDelivery).captured.filter((item) => item.message.tag === draft.id).length;
    const tried = captured();
    expect(await dispatcher.runCompany(LOTUS_ID, { now: new Date(start.getTime() + 60_000), only: [draft.id] })).toBe(0);
    expect(captured()).toBe(tried);
    const rows = (await asAdmin((client) => client.query<{ status: string; reason: string }>('SELECT status, reason FROM push.deliveries WHERE send_id = $1', [draft.id]))).rows;
    expect(rows).toEqual([{ status: 'skipped', reason: 'subscription_not_active' }]);
  }, 60_000);

  it('roles and isolation: Viewer reads, Agency only its brands, another company sees nothing', async () => {
    const listed = (await viewer.get('/v1/push/sends').expect(200)).body.items as { id: string; brand: { id: string } }[];
    expect(listed.some((item) => item.brand.id === kids)).toBe(true);
    const ours = listed.find((item) => item.brand.id === kids)!;
    await agency.get(`/v1/push/sends/${ours.id}`).expect(404);
    expect(((await agency.get('/v1/push/sends').expect(200)).body.items as { brand: { id: string } }[]).every((item) => item.brand.id !== kids)).toBe(true);
    await desert.get(`/v1/push/sends/${ours.id}`).expect(404);
    expect((await desert.get('/v1/push/sends').expect(200)).body.items.some((item: { id: string }) => item.id === ours.id)).toBe(false);
    // The prompt's site key only answers for its own brand; another company cannot read Lotus subscriptions.
    const theirs = (await asAdmin((client) => client.query(`SELECT count(*)::int AS count FROM push.subscriptions WHERE tenant_id <> $1 AND brand_id = $2`, [LOTUS_ID, kids]))).rows[0].count;
    expect(theirs).toBe(0);
  }, 60_000);
});
