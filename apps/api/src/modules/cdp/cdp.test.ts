// M21-01: the Events API through the API — write keys (shown once, hashed, revoked, audited), the
// public endpoints (keys, origins, limits, sizes, duplicates), consent (counted only, anonymous,
// linked), identify by a server key (new contact, user id joins browsers), the timeline and event
// log, the numbers and live list, retention and erasure.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { CdpIngestService } from './ingest.service.js';
import { hashWriteKey } from './cdp-rules.js';

const consentAll = { consent: { analytics: true, marketing: true } };

describe('M21-01 Events API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let brandId: string;
  let serverKey: string;
  let jsKey: string;
  let jsSourceId: string;
  let serverSourceId: string;
  let logStart = '0';

  const post = (path: 'events' | 'batch', body: unknown, headers: Record<string, string> = {}) => {
    const call = request(app.getHttpServer()).post(`/v1/public/cdp/${path}`);
    for (const [name, value] of Object.entries(headers)) call.set(name, value);
    return call.send(typeof body === 'string' ? body : JSON.stringify(body));
  };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    // Other test files may have published cdp.* events already: only this file's count.
    logStart = (await asAdmin((db) => db.query<{ seq: string }>('SELECT coalesce(max(seq), 0) AS seq FROM eventlog.events'))).rows[0]!.seq;
    brandId = (await asAdmin((db) => db.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY name LIMIT 1`, [LOTUS_ID]))).rows[0]!.id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('write keys: made by integrations:manage, shown once, stored hashed, audited; viewers read only', async () => {
    const made = (await owner.post('/v1/cdp/sources').send({ name: 'Shop backend', platform: 'server', brandId }).expect(201)).body;
    expect(made.key).toMatch(/^whcdp_[A-Za-z0-9_-]{43}$/);
    expect(made.item).toMatchObject({ name: 'Shop backend', platform: 'server', publicKey: false, status: 'active', prefix: made.key.slice(0, 10), brand: { id: brandId } });
    serverKey = made.key;
    serverSourceId = made.item.id;
    const js = (await owner.post('/v1/cdp/sources').send({ name: 'Website', platform: 'javascript', allowedOrigins: ['https://shop.lotus.example'] }).expect(201)).body;
    jsKey = js.key;
    jsSourceId = js.item.id;
    expect(js.item).toMatchObject({ publicKey: true, allowedOrigins: ['https://shop.lotus.example'] });

    const stored = (await asAdmin((db) => db.query('SELECT key_hash FROM cdp.sources WHERE id = $1', [serverSourceId]))).rows[0];
    expect(stored.key_hash).toBe(hashWriteKey(serverKey));
    const list = (await viewer.get('/v1/cdp/sources').expect(200)).body;
    expect(JSON.stringify(list)).not.toContain(serverKey);
    expect(list.can.manage).toBe(false);
    await viewer.post('/v1/cdp/sources').send({ name: 'x', platform: 'server' }).expect(403);
    await owner.post('/v1/cdp/sources').send({ name: 'x', platform: 'server', allowedOrigins: ['https://a.example'] }).expect(400);
    await owner.post('/v1/cdp/sources').send({ name: '', platform: 'fax' }).expect(400);
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'cdp_source' AND record_id = ANY($2::text[]) ORDER BY occurred_at`, [LOTUS_ID, [serverSourceId, jsSourceId]]))).rows;
    expect(audit.map((row) => row.action)).toEqual(['create', 'create']);
  });

  it('refuses a missing, unknown or wrong-origin key, too many events and too large a body', async () => {
    const event = { type: 'track', event: 'Viewed', anonymousId: 'anon-aaaaaaaa' };
    expect((await post('events', event).expect(401)).body.error.code).toBe('cdp_key_invalid');
    await post('events', event, { Authorization: 'Bearer whcdp_' + 'x'.repeat(43) }).expect(401);
    expect((await post('events', event, { Authorization: `Bearer ${jsKey}`, Origin: 'https://evil.example' }).expect(403)).body.error.code).toBe('cdp_origin_not_allowed');
    expect((await post('batch', { batch: Array.from({ length: 101 }, () => event) }, { Authorization: `Bearer ${serverKey}` }).expect(413)).body.error.code).toBe('cdp_batch_too_large');
    expect((await post('events', { ...event, properties: { pad: 'x'.repeat(600_000) } }, { Authorization: `Bearer ${serverKey}` }).expect(413)).body.error.code).toBe('payload_too_large');
    expect((await post('events', 'not json', { Authorization: `Bearer ${serverKey}` }).expect(400)).body.error.code).toBe('cdp_event_invalid');
    // CORS for browsers.
    const preflight = await request(app.getHttpServer()).options('/v1/public/cdp/batch').set('Origin', 'https://shop.lotus.example').expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('*');
  });

  it('consent: without it an event is only counted; with analytics it is kept anonymously; personal-looking values are masked; duplicates are skipped', async () => {
    const origin = { Origin: 'https://shop.lotus.example', 'Content-Type': 'text/plain' };
    const answer = (
      await post('batch', {
        writeKey: jsKey,
        batch: [
          { type: 'page', anonymousId: 'anon-bbbbbbbb', messageId: 'p-1', properties: { path: '/pricing' } },
          { type: 'page', anonymousId: 'anon-bbbbbbbb', messageId: 'p-2', properties: { path: '/pricing' }, context: { consent: { analytics: true } } },
          { type: 'track', event: 'Signed Up', anonymousId: 'anon-bbbbbbbb', messageId: 'p-3', properties: { plan: 'pro', email: 'asha@example.test' }, context: { consent: { analytics: true } } },
          { type: 'track', event: 'Signed Up', anonymousId: 'anon-bbbbbbbb', messageId: 'p-3', context: { consent: { analytics: true } } },
          { type: 'track', event: 'bad name!', anonymousId: 'anon-bbbbbbbb' },
        ],
      }, origin).expect(200)
    ).body;
    expect(answer).toEqual({ received: 5, kept: 2, counted: 1, duplicates: 1, refused: [{ index: 4, reason: 'invalid' }] });
    const kept = (await asAdmin((db) => db.query(`SELECT type, name, anonymous_id, user_id, contact_id, properties, context FROM cdp.events WHERE source_id = $1 ORDER BY received_at, message_id`, [jsSourceId]))).rows;
    expect(kept).toHaveLength(2);
    expect(kept[0].anonymous_id).toMatch(/^[0-9a-f]{64}$/);
    expect(kept[0].anonymous_id).not.toContain('anon-bbbbbbbb');
    expect(kept.find((row) => row.type === 'track').properties).toEqual({ plan: 'pro', email: '[hidden]' });
    expect(kept.find((row) => row.type === 'page').context).toEqual({ page: { path: '/pricing' } });
    // Not on any timeline: published to the event log as cdp.<type> with no person.
    const logged = (await asAdmin((db) => db.query(`SELECT name, contact_id, properties FROM eventlog.events WHERE tenant_id = $1 AND name LIKE 'cdp.%' AND seq > $2 ORDER BY seq`, [LOTUS_ID, logStart]))).rows;
    expect(logged.map((row) => row.name)).toEqual(['cdp.page', 'cdp.track']);
    expect(logged[1]).toMatchObject({ contact_id: null, properties: { event: 'Signed Up' } });
    // A browser's privacy signal drops a public key's event.
    expect((await post('events', { writeKey: jsKey, type: 'page', anonymousId: 'anon-bbbbbbbb', context: { consent: { analytics: true } } }, { ...origin, 'Sec-GPC': '1' }).expect(200)).body.refused).toEqual([{ index: 0, reason: 'privacy_signal' }]);
  });

  it('identify: a public key waits; a server key joins the user id to a person (new contact), and their browsers\' events go on the timeline', async () => {
    const origin = { Origin: 'https://shop.lotus.example' };
    // The website sends a user id it says is u-77 (with marketing consent): kept, nobody named yet.
    await post('batch', { writeKey: jsKey, batch: [
      { type: 'page', anonymousId: 'anon-cccccccc', userId: 'u-77', properties: { path: '/pricing' }, context: consentAll },
      { type: 'identify', anonymousId: 'anon-cccccccc', userId: 'u-77', traits: { email: 'ravi.cdp@example.test' }, context: consentAll },
    ] }, origin).expect(200);
    let contact = (await asAdmin((db) => db.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = 'ravi.cdp@example.test'`, [LOTUS_ID]))).rows[0];
    expect(contact).toBeUndefined();
    // The shop's server names u-77: a new contact (the source's brand), and the browser's page view moves to them.
    const answer = (await post('events', { type: 'identify', userId: 'u-77', traits: { email: 'Ravi.CDP@example.test', firstName: 'Ravi', lastName: 'K' }, context: consentAll }, { Authorization: `Bearer ${serverKey}` }).expect(200)).body;
    expect(answer.kept).toBe(1);
    contact = (await asAdmin((db) => db.query(`SELECT id, display_name, source, brand_ids FROM contacts.contacts WHERE tenant_id = $1 AND email = 'ravi.cdp@example.test'`, [LOTUS_ID]))).rows[0];
    expect(contact).toMatchObject({ display_name: 'Ravi K', source: 'events_api', brand_ids: [brandId] });
    const timeline = async () => (await asAdmin((db) => db.query(`SELECT type, channel, summary, source FROM contacts.events WHERE contact_id = $1 AND source = 'events_api' ORDER BY occurred_at, seq`, [contact.id]))).rows;
    expect(await timeline()).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'created' }),
      expect.objectContaining({ type: 'page_view', channel: 'web', summary: { via: 'events_api', page: '/pricing' } }),
    ]));
    expect(await timeline()).toHaveLength(2);
    // Later website events of that browser go straight to the person.
    await post('events', { writeKey: jsKey, type: 'track', event: 'Added To Cart', anonymousId: 'anon-cccccccc', properties: { sku: 'A-1' }, context: consentAll }, origin).expect(200);
    expect((await timeline()).at(-1)).toMatchObject({ type: 'site_event', summary: { event: 'Added To Cart', props: { sku: 'A-1' } } });
    const ids = (await asAdmin((db) => db.query(`SELECT kind, contact_id, linked_via FROM cdp.identifiers WHERE tenant_id = $1 AND contact_id = $2 ORDER BY kind`, [LOTUS_ID, contact.id]))).rows;
    expect(ids).toEqual([
      { kind: 'anonymous_id', contact_id: contact.id, linked_via: 'user_id' },
      { kind: 'user_id', contact_id: contact.id, linked_via: 'server_identify' },
    ]);
    // A public key's identify never reaches an existing contact by email.
    await post('events', { writeKey: jsKey, type: 'identify', anonymousId: 'anon-dddddddd', traits: { email: 'ravi.cdp@example.test' }, context: consentAll }, origin).expect(200);
    expect((await asAdmin((db) => db.query(`SELECT contact_id FROM cdp.identifiers WHERE tenant_id = $1 AND kind = 'anonymous_id' AND contact_id IS NULL`, [LOTUS_ID]))).rowCount).toBeGreaterThan(0);
  });

  it('the person\'s ledger wins: a withdrawn site_marketing keeps events anonymous', async () => {
    const contact = (await asAdmin((db) => db.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = 'ravi.cdp@example.test'`, [LOTUS_ID]))).rows[0]!;
    await asAdmin((db) => db.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'site_marketing', 'withdrawn', 'manual', now())`, [LOTUS_ID, contact.id]));
    await post('events', { type: 'track', event: 'Order Completed', userId: 'u-77', anonymousId: 'server-anon-1', context: consentAll }, { Authorization: `Bearer ${serverKey}` }).expect(200);
    const row = (await asAdmin((db) => db.query(`SELECT user_id, contact_id, consent FROM cdp.events WHERE source_id = $1 AND name = 'Order Completed'`, [serverSourceId]))).rows[0];
    expect(row).toEqual({ user_id: null, contact_id: null, consent: { analytics: true, marketing: false } });
  });

  it('numbers, the live list (no personal values), limits, revoke, retention and erasure', async () => {
    const list = (await owner.get('/v1/cdp/sources').expect(200)).body.items;
    const js = list.find((item: { id: string }) => item.id === jsSourceId);
    expect(js.today).toMatchObject({ kept: 6, counted: 1, duplicates: 1, refused: { invalid: 1, privacy_signal: 1 } });
    expect(js.lastEventAt).not.toBeNull();
    const recent = (await viewer.get(`/v1/cdp/sources/${jsSourceId}/events`).expect(200)).body.items;
    expect(recent[0]).toMatchObject({ type: 'identify', known: false });
    expect(recent.find((item: { name: string | null }) => item.name === 'Added To Cart')).toMatchObject({ type: 'track', propertyKeys: ['sku'], known: true });
    expect(JSON.stringify(recent)).not.toMatch(/anon-|u-77|example\.test/);

    // Rate limit: the key's minute is full.
    await asAdmin((db) => db.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, 5000, $2) ON CONFLICT (key) DO UPDATE SET count = 5000, last_request = $2`, [`v1:cdp:key:${serverSourceId}`, Date.now()]));
    expect((await post('events', { type: 'track', event: 'x', userId: 'u-1', context: consentAll }, { Authorization: `Bearer ${serverKey}` }).expect(429)).body.error.code).toBe('too_many_requests');
    await asAdmin((db) => db.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:cdp:%'`));

    // Revoked: the key stops at once.
    await owner.delete(`/v1/cdp/sources/${serverSourceId}`).expect(200);
    await owner.delete(`/v1/cdp/sources/${serverSourceId}`).expect(409);
    await post('events', { type: 'track', event: 'x', userId: 'u-1' }, { Authorization: `Bearer ${serverKey}` }).expect(401);

    // Retention: events older than the pack's days go.
    await asAdmin((db) => db.query(`UPDATE cdp.events SET occurred_at = now() - interval '200 days' WHERE source_id = $1 AND type = 'page' AND contact_id IS NULL`, [jsSourceId]));
    const purged = await app.get(CdpIngestService).purgeCompany(LOTUS_ID);
    expect(purged.events).toBeGreaterThan(0);

    // Erasure: the person's CDP events and identifiers go.
    const contact = (await asAdmin((db) => db.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = 'ravi.cdp@example.test'`, [LOTUS_ID]))).rows[0]!;
    await asAdmin(async (db) => {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      const { eraseCdpData } = await import('./ingest.service.js');
      await eraseCdpData(db as never, contact.id);
      await db.query('COMMIT');
    });
    expect((await asAdmin((db) => db.query('SELECT 1 FROM cdp.identifiers WHERE contact_id = $1 UNION ALL SELECT 1 FROM cdp.events WHERE contact_id = $1', [contact.id]))).rowCount).toBe(0);
  });
});
