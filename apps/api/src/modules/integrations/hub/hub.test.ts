// M22-01: the connector framework through the API — the catalogue and permissions, OAuth with the
// local mock consent screen (state once, this company only, tokens sealed), sync runs as jobs (one
// open run, retries on temporary failures, a refused credential stops), token refresh, the mapping
// screen's rules, the schedule, provider webhooks (signature, replay, size), the data region and
// disconnect, each in the audit log.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth, runOpenSync } from '../../../../test/hub-helpers.js';
import { Database } from '../../../database/database.js';
import { addTombstones } from '../../contacts/tombstones.js';
import { providerOf } from './catalogue.js';
import { HubRecordsService } from './hub-records.service.js';
import { HubService } from './hub.service.js';
import { signatureHeaders, verifySignature } from './signatures.js';

describe('M22-01 connector framework', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let connectionId: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  }, 60_000);

  afterAll(async () => {
    // The tests run sync jobs directly, so their queued jobs are cleared for the suites after.
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('lists the catalogue to integrations:view; changes need integrations:manage', async () => {
    const list = (await viewer.get('/v1/connectors').expect(200)).body;
    expect(list.can.manage).toBe(false);
    const hubspot = list.items.find((item: { provider: string }) => item.provider === 'hubspot');
    expect(hubspot).toMatchObject({ name: 'HubSpot', category: 'crm', auth: 'oauth', ready: true, status: 'not_connected' });
    expect(list.items.map((item: { category: string }) => item.category)).toEqual(expect.arrayContaining(['crm', 'store', 'payments', 'support', 'analytics', 'warehouse', 'collaboration']));
    await viewer.post('/v1/connectors/hubspot/oauth/start').send({ mode: 'mock' }).expect(403);
    await owner.get('/v1/connectors/no-such').expect(404);
  });

  it('OAuth with the mock consent screen: state once, this company only; tokens sealed and never shown', async () => {
    const started = (await owner.post('/v1/connectors/hubspot/oauth/start').send({ mode: 'mock' }).expect(200)).body;
    expect(started.authorizeUrl).toContain('/settings/connectors/mock/hubspot/authorize?state=');
    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const stored = (await asAdmin((db) => db.query('SELECT oauth_state_hash FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = $2', [LOTUS_ID, 'hubspot']))).rows[0];
    expect(stored.oauth_state_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.oauth_state_hash).not.toBe(state);
    // Another company cannot get a code for, or finish, this state.
    await desert.post('/v1/connectors/hubspot/oauth/mock-consent').send({ state }).expect(400);
    const { code } = (await owner.post('/v1/connectors/hubspot/oauth/mock-consent').send({ state }).expect(200)).body;
    expect((await desert.post('/v1/connectors/oauth/callback').send({ state, code }).expect(400)).body.error.code).toBe('hub_oauth_state_invalid');
    const done = (await owner.post('/v1/connectors/oauth/callback').send({ state, code }).expect(200)).body;
    expect(done).toMatchObject({ status: 'connected', mode: 'mock', accountLabel: expect.stringContaining('HubSpot mock'), syncEveryMinutes: 60 });
    expect(done.credentialLast4).toHaveLength(4);
    connectionId = (await asAdmin((db) => db.query('SELECT id FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = $2', [LOTUS_ID, 'hubspot']))).rows[0].id;
    await owner.post('/v1/connectors/oauth/callback').send({ state, code }).expect(400);
    const row = (await asAdmin((db) => db.query('SELECT credentials_encrypted, webhook_secret_encrypted, token_expires_at FROM integrations.hub_connections WHERE id = $1', [connectionId]))).rows[0];
    expect(row.credentials_encrypted).toMatch(/^v1\./);
    expect(row.credentials_encrypted).not.toContain('mock_at_');
    expect(row.webhook_secret_encrypted).toMatch(/^v1\./);
    const detail = JSON.stringify((await viewer.get('/v1/connectors/hubspot').expect(200)).body);
    expect(detail).not.toMatch(/mock_at_|mock_rt_|whhook_/);
    const audit = (await asAdmin((db) => db.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'connector' AND record_id = $2 ORDER BY occurred_at`, [LOTUS_ID, connectionId]))).rows;
    expect(audit[0]).toMatchObject({ action: 'create', after: { provider: 'hubspot', status: 'connected' } });
    expect(JSON.stringify(audit)).not.toContain('mock_at_');
  });

  it('the first sync is a job: people matched on email or created, linked in the identity graph, once', async () => {
    const again = (await owner.post('/v1/connectors/hubspot/sync').expect(200)).body;
    expect(again.created).toBe(false);
    const jobs = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM platform.jobs WHERE tenant_id = $1 AND type = 'hub.sync'`, [LOTUS_ID]))).rows[0].n;
    expect(jobs).toBe(1);
    const result = await runOpenSync(app, LOTUS_ID, 'hubspot');
    expect(result.error).toBeNull();
    expect(result.counts!.contacts).toMatchObject({ received: 6, matched: 2, created: 4 });
    const ids = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM cdp.identifiers WHERE tenant_id = $1 AND value LIKE 'hubspot:%' AND value NOT LIKE 'hubspot:whin\\_%' AND linked_via = 'connector'`, [LOTUS_ID]))).rows[0].n;
    expect(ids).toBe(6);
    const made = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1 AND source = 'hubspot'`, [LOTUS_ID]))).rows[0].n;
    expect(made).toBe(4);
    const linked = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM contacts.events WHERE tenant_id = $1 AND type = 'connector_linked' AND source = 'hubspot'`, [LOTUS_ID]))).rows[0].n;
    expect(linked).toBe(2);
    const detail = (await owner.get('/v1/connectors/hubspot').expect(200)).body;
    expect(detail.runs[0]).toMatchObject({ status: 'done', trigger: 'connect', tries: 1 });
    expect(detail.totalCounts.contacts.created).toBe(4);
    // A second run finds nothing new (cursors moved).
    await owner.post('/v1/connectors/hubspot/sync').expect(200);
    const second = await runOpenSync(app, LOTUS_ID, 'hubspot');
    // Only what the first run sent back to HubSpot comes in again (as itself: nothing new is made).
    expect(second.counts!.contacts!.created ?? 0).toBe(0);
    expect(second.counts!.deal_stages).toEqual({ received: 0 });
    const audit = (await asAdmin((db) => db.query(`SELECT actor_type, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'connector' AND action = 'sync' ORDER BY occurred_at`, [LOTUS_ID]))).rows;
    // Both runs can share a timestamp, so look the entries up by content rather than by order.
    expect(audit.map((entry) => entry.after)).toContainEqual(expect.objectContaining({ result: 'done', 'contacts.created': 4 }));
    expect(audit.map((entry) => entry.actor_type)).toContain('user');
  });

  it('retries a temporary failure with the job queue; a refused credential stops at once', async () => {
    await owner.post('/v1/connectors/hubspot/mock/failures').send({ kind: 'temporary', times: 2 }).expect(200);
    await owner.post('/v1/connectors/hubspot/sync').expect(200);
    const first = await runOpenSync(app, LOTUS_ID, 'hubspot', 1);
    expect(first.error).not.toBeNull();
    let run = (await owner.get('/v1/connectors/hubspot').expect(200)).body.runs[0];
    expect(run).toMatchObject({ status: 'retrying', errorCode: 'temporary_failure', tries: 1 });
    expect((await runOpenSync(app, LOTUS_ID, 'hubspot', 2)).error).not.toBeNull();
    expect((await runOpenSync(app, LOTUS_ID, 'hubspot', 3)).error).toBeNull();
    run = (await owner.get('/v1/connectors/hubspot').expect(200)).body.runs[0];
    expect(run).toMatchObject({ status: 'done', tries: 3 });

    await owner.post('/v1/connectors/hubspot/mock/failures').send({ kind: 'credential', times: 1 }).expect(200);
    await owner.post('/v1/connectors/hubspot/sync').expect(200);
    expect((await runOpenSync(app, LOTUS_ID, 'hubspot', 1)).error).toBeNull();
    const detail = (await owner.get('/v1/connectors/hubspot').expect(200)).body;
    expect(detail.runs[0]).toMatchObject({ status: 'failed', errorCode: 'credential_rejected', tries: 1 });
    expect(detail).toMatchObject({ status: 'failed', statusReason: 'credential_rejected' });
    // Test again: the practice failure is used up, so it is Connected again.
    expect((await owner.post('/v1/connectors/hubspot/test').expect(200)).body.status).toBe('connected');
  });

  it('refreshes an OAuth token that is about to run out', async () => {
    const before = (await asAdmin((db) => db.query(`UPDATE integrations.hub_connections SET token_expires_at = now() - interval '1 minute' WHERE id = $1 RETURNING credentials_encrypted`, [connectionId]))).rows[0];
    await owner.post('/v1/connectors/hubspot/sync').expect(200);
    expect((await runOpenSync(app, LOTUS_ID, 'hubspot')).error).toBeNull();
    const after = (await asAdmin((db) => db.query(`SELECT credentials_encrypted, token_expires_at > now() + interval '30 minutes' AS fresh FROM integrations.hub_connections WHERE id = $1`, [connectionId]))).rows[0];
    expect(after.fresh).toBe(true);
    expect(after.credentials_encrypted).not.toBe(before.credentials_encrypted);
  });

  it('the mapping screen: provider fields only, allowed targets, each once, an identifier; audited', async () => {
    const detail = (await owner.get('/v1/connectors/hubspot').expect(200)).body;
    expect(detail.mapping.contacts).toMatchObject({ email: 'email', firstname: 'first_name', jobtitle: null });
    expect(detail.targets.map((target: { key: string }) => target.key)).toEqual(expect.arrayContaining(['email', 'phone', 'city']));
    const fields = { ...detail.mapping.contacts };
    const bad = async (body: object, code: string) => expect(JSON.stringify((await owner.put('/v1/connectors/hubspot/mapping').send(body).expect(400)).body)).toContain(code);
    await bad({ object: 'contacts', fields: { ...fields, jobtitle: 'password' } }, 'invalid_choice');
    await bad({ object: 'contacts', fields: { ...fields, jobtitle: 'city' } }, 'hub_mapping_duplicate');
    await bad({ object: 'contacts', fields: { ...fields, email: null, phone: null } }, 'hub_mapping_needs_identifier');
    await bad({ object: 'contacts', fields: { ...fields, secret: 'email' } }, 'invalid_choice');
    await bad({ object: 'orders', fields }, 'invalid_choice');
    await viewer.put('/v1/connectors/hubspot/mapping').send({ object: 'contacts', fields }).expect(403);
    const saved = (await owner.put('/v1/connectors/hubspot/mapping').send({ object: 'contacts', fields: { ...fields, city: null, company: 'city' } }).expect(200)).body;
    expect(saved.mapping.contacts).toMatchObject({ city: null, company: 'city' });
    const audit = (await asAdmin((db) => db.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'connector_mapping' ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(audit).toMatchObject({ before: { city: 'city', company: 'company_name' }, after: { city: null, company: 'city' } });
    await owner.put('/v1/connectors/hubspot/mapping').send({ object: 'contacts', fields }).expect(200);
  });

  it('the schedule adds runs when due (once), and is audited', async () => {
    await owner.put('/v1/connectors/hubspot/schedule').send({ everyMinutes: 7 }).expect(400);
    expect((await owner.put('/v1/connectors/hubspot/schedule').send({ everyMinutes: 15 }).expect(200)).body.syncEveryMinutes).toBe(15);
    await asAdmin((db) => db.query(`UPDATE integrations.hub_connections SET last_sync_requested_at = now() - interval '20 minutes' WHERE id = $1`, [connectionId]));
    expect(await app.get(HubService).scheduleDue()).toBeGreaterThanOrEqual(1);
    expect(await app.get(HubService).scheduleDue()).toBe(0);
    const run = (await owner.get('/v1/connectors/hubspot').expect(200)).body.runs[0];
    expect(run).toMatchObject({ trigger: 'schedule', status: 'waiting' });
    expect((await runOpenSync(app, LOTUS_ID, 'hubspot')).error).toBeNull();
  });

  it('provider webhooks: signed with the provider scheme, once per event id, size limited', async () => {
    const activity = (await owner.post('/v1/connectors/hubspot/mock/activity').expect(200)).body;
    expect(activity).toMatchObject({ records: 1, webhook: { duplicate: false } });
    const event = (await owner.get('/v1/connectors/hubspot').expect(200)).body.webhookEvents[0];
    expect(event).toMatchObject({ topic: 'contact.creation', status: 'processed', counts: { contacts: { created: 1 } } });

    // Through HTTP, with the provider's own signature.
    const secret = app.get(HubService).box.open((await asAdmin((db) => db.query('SELECT webhook_secret_encrypted FROM integrations.hub_connections WHERE id = $1', [connectionId]))).rows[0].webhook_secret_encrypted, `${LOTUS_ID}/hub:hubspot/webhook`);
    const path = `/v1/public/connector-webhooks/${connectionId}`;
    const objectId = (await asAdmin((db) => db.query(`SELECT external_id FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'hubspot' AND object = 'contacts' ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0].external_id;
    const body = JSON.stringify([{ eventId: 987654, subscriptionType: 'contact.propertyChange', objectId }]);
    const apiUrl = (app.get(HubService) as unknown as { config: { apiPublicUrl: string } }).config.apiPublicUrl;
    const signed = signatureHeaders('hubspot', secret, body, { method: 'POST', url: `${apiUrl}${path}` });
    const send = (headers: Record<string, string>, payload = body) => {
      const call = request(app.getHttpServer()).post(path).set('content-type', 'application/json');
      for (const [name, value] of Object.entries(headers)) call.set(name, value);
      return call.send(payload);
    };
    expect((await send(signed).expect(200)).body).toEqual({ received: true, duplicate: false });
    expect((await send(signed).expect(200)).body).toEqual({ received: true, duplicate: true });
    expect((await send({ ...signed, 'x-hubspot-signature-v3': Buffer.alloc(32).toString('base64') }).expect(401)).body.error.code).toBe('webhook_signature_invalid');
    const old = signatureHeaders('hubspot', secret, body, { method: 'POST', url: `${apiUrl}${path}` }, new Date(Date.now() - 10 * 60_000));
    expect((await send(old).expect(401)).body.error.code).toBe('webhook_signature_expired');
    await send(signed, JSON.stringify([{ pad: 'x'.repeat(300_000) }])).expect(413);
    await request(app.getHttpServer()).post('/v1/public/connector-webhooks/not-a-uuid').send('{}').expect(403);
  });

  it('every signature scheme checks in constant time, refuses a changed body and old times', () => {
    const now = new Date();
    for (const scheme of ['whinora', 'hubspot', 'shopify', 'woocommerce', 'magento', 'razorpay', 'stripe', 'zendesk', 'intercom', 'segment', 'slack', 'teams'] as const) {
      const body = '{"id":"evt_1"}';
      const req = { method: 'POST', url: 'https://api.example.test/hook' };
      const headers = signatureHeaders(scheme, 'c2VjcmV0LXNlY3JldC1zZWNyZXQ=', body, req, now);
      const read = (name: string) => headers[name.toLowerCase()];
      expect(verifySignature(scheme, 'c2VjcmV0LXNlY3JldC1zZWNyZXQ=', Buffer.from(body), read, req, now)).toEqual({ ok: true });
      expect(verifySignature(scheme, 'c2VjcmV0LXNlY3JldC1zZWNyZXQ=', Buffer.from('{"id":"evt_2"}'), read, req, now).ok).toBe(false);
      expect(verifySignature(scheme, 'other-secret-value', Buffer.from(body), read, req, now).ok).toBe(false);
      expect(verifySignature(scheme, 'c2VjcmV0LXNlY3JldC1zZWNyZXQ=', Buffer.from(body), () => undefined, req, now)).toEqual({ ok: false, reason: 'malformed' });
    }
    for (const scheme of ['hubspot', 'stripe', 'zendesk', 'slack', 'whinora'] as const) {
      const body = '{}';
      const req = { method: 'POST', url: 'https://api.example.test/hook' };
      const headers = signatureHeaders(scheme, 'secret-secret-secret', body, req, new Date(now.getTime() - 6 * 60_000));
      expect(verifySignature(scheme, 'secret-secret-secret', Buffer.from(body), (name) => headers[name], req, now)).toEqual({ ok: false, reason: 'too_old' });
    }
  });

  it('live mode: refused on the region rule, and a live OAuth needs the provider app', async () => {
    await asAdmin((db) => db.query('UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1', [LOTUS_ID]));
    expect((await owner.post('/v1/connectors/hubspot/oauth/start').send({ mode: 'live' }).expect(409)).body.error.code).toBe('hub_region_not_allowed');
    await asAdmin((db) => db.query('UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1', [LOTUS_ID]));
    expect((await owner.post('/v1/connectors/hubspot/oauth/start').send({ mode: 'live' }).expect(409)).body.error.code).toBe('hub_live_app_missing');
    await owner.post('/v1/connectors/no_such_app/oauth/start').send({ mode: 'mock' }).expect(404);
  });

  it('disconnect erases the credentials and the webhook secret; audited', async () => {
    await viewer.delete('/v1/connectors/hubspot').expect(403);
    const after = (await owner.delete('/v1/connectors/hubspot').expect(200)).body;
    expect(after).toMatchObject({ status: 'not_connected', credentialLast4: null, hasWebhookSecret: false, syncEveryMinutes: null });
    const row = (await asAdmin((db) => db.query('SELECT credentials_encrypted, webhook_secret_encrypted FROM integrations.hub_connections WHERE id = $1', [connectionId]))).rows[0];
    expect(row).toEqual({ credentials_encrypted: null, webhook_secret_encrypted: null });
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'connector' AND record_id = $2 ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID, connectionId]))).rows[0];
    expect(audit.action).toBe('delete');
    // A webhook to a disconnected connection is refused.
    await request(app.getHttpServer()).post(`/v1/public/connector-webhooks/${connectionId}`).set('content-type', 'application/json').send('[]').expect(401);
    // Connect again for the later stories' tests in this file.
    expect((await connectOAuth(owner, 'hubspot')).status).toBe('connected');
  });
  it('a reconnect changes nothing until it succeeds; other settings are kept (review issue 4)', async () => {
    const values = { storeUrl: 'https://shop.lotus.example', consumerKey: 'ck_mock_11111111', consumerSecret: 'cs_mock_11111111' };
    expect((await owner.post('/v1/connectors/woocommerce/keys').send({ mode: 'mock', values }).expect(200)).body).toMatchObject({ status: 'connected', credentialLast4: '1111' });
    const row = async () => (await asAdmin((db) => db.query(`SELECT mode, status, settings, credential_last4, credentials_encrypted, pending_connect FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = 'woocommerce'`, [LOTUS_ID]))).rows[0];
    await asAdmin((db) => db.query(`UPDATE integrations.hub_connections SET settings = settings || '{"channel": "#keep-me", "alertApprovals": false}' WHERE tenant_id = $1 AND provider = 'woocommerce'`, [LOTUS_ID]));
    const before = await row();
    // Refused new keys: the working connection keeps its keys, settings and status.
    const refused = (await owner.post('/v1/connectors/woocommerce/keys').send({ mode: 'mock', values: { ...values, storeUrl: 'https://other.lotus.example', consumerSecret: 'cs_wrong_22222222' } }).expect(409)).body;
    expect(refused.error.code).toBe('hub_reconnect_refused');
    expect(await row()).toEqual(before);
    // Accepted: the typed values replace the old ones, every other setting stays.
    await owner.post('/v1/connectors/woocommerce/keys').send({ mode: 'mock', values: { ...values, storeUrl: 'https://other.lotus.example', consumerKey: 'ck_mock_33333333' } }).expect(200);
    expect(await row()).toMatchObject({ status: 'connected', credential_last4: '3333', settings: { storeUrl: 'https://other.lotus.example', channel: '#keep-me', alertApprovals: false } });

    // OAuth: starting a reconnect (here in live mode) leaves the live row as it is until the callback.
    await asAdmin((db) => db.query(`UPDATE integrations.hub_connections SET settings = settings || '{"channel": "#keep-me"}' WHERE tenant_id = $1 AND provider = 'hubspot'`, [LOTUS_ID]));
    const hubspot = async () => (await asAdmin((db) => db.query(`SELECT mode, status, settings, credentials_encrypted, pending_connect FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = 'hubspot'`, [LOTUS_ID]))).rows[0];
    const was = await hubspot();
    process.env.HUB_HUBSPOT_CLIENT_ID = 'test-client';
    process.env.HUB_HUBSPOT_CLIENT_SECRET = 'test-secret';
    try {
      await owner.post('/v1/connectors/hubspot/oauth/start').send({ mode: 'live' }).expect(200);
    } finally {
      delete process.env.HUB_HUBSPOT_CLIENT_ID;
      delete process.env.HUB_HUBSPOT_CLIENT_SECRET;
    }
    const waiting = await hubspot();
    expect(waiting).toMatchObject({ mode: 'mock', status: 'connected', settings: was.settings, credentials_encrypted: was.credentials_encrypted, pending_connect: { mode: 'live', settings: {} } });
    // A finished mock reconnect applies its mode and keeps the other settings.
    expect((await connectOAuth(owner, 'hubspot')).status).toBe('connected');
    expect(await hubspot()).toMatchObject({ mode: 'mock', status: 'connected', settings: { channel: '#keep-me' }, pending_connect: null });
  });

  it('a connector never fills in an erased email or phone on a matched person (review issue 5, WD-260)', async () => {
    const database = app.get(Database);
    const records = app.get(HubRecordsService);
    const erasedEmail = 'erased.person.hub@example.test';
    const result = await database.inTenant(LOTUS_ID, async (client) => {
      const person = (await client.query<{ id: string; phone: string }>(`INSERT INTO contacts.contacts (first_name, display_name, phone, source, brand_ids, language) SELECT 'Hub', 'Hub fill test', '+919800012345', 'manual', ARRAY[id], 'en' FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1 RETURNING id, phone`)).rows[0]!;
      const gone = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts ORDER BY seq LIMIT 1`)).rows[0]!;
      await addTombstones(client, gone.id, [{ kind: 'email', value: erasedEmail }]);
      const provider = providerOf('hubspot')!;
      const context = { client, tenantId: LOTUS_ID, connectionId: connectionId, provider, object: provider.objects[0]!, mapping: {}, cdpSourceId: connectionId, country: 'IN', currency: 'INR', now: new Date() };
      const found = await records.person(context, null, { phone: '+919800012345', email: erasedEmail, city: 'Pune' }, true);
      const after = (await client.query<{ email: string | null; city: string | null }>(`SELECT email, city FROM contacts.contacts WHERE id = $1`, [person.id])).rows[0]!;
      return { found, after, id: person.id };
    });
    expect(result.found).toEqual({ contactId: result.id, outcome: 'linked' });
    // The city is filled; the erased email is not.
    expect(result.after).toEqual({ email: null, city: 'Pune' });
  });
});
