// M21-02: the SDK core (packages/cdp-sdk) talks to a real running API — a server client with the key in
// the header, and a browser-style client with the key in a text/plain body — and the events land on
// the person's profile. Lives in test/ because it imports the SDK package from outside apps/api/src.
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient, createServerClient, memoryStorage, type SdkError } from '../../../packages/cdp-sdk/src/core.js';
import { LOTUS_ID, LOTUS_OWNER } from './sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from './test-app.js';

describe('M21-02 SDK against the running API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let endpoint: string;
  let serverKey: string;
  let appKey: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    endpoint = `http://127.0.0.1:${port}/v1/public/cdp/batch`;
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    const brandId = (await asAdmin((db) => db.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY name LIMIT 1`, [LOTUS_ID]))).rows[0]!.id;
    serverKey = (await owner.post('/v1/cdp/sources').send({ name: 'SDK server', platform: 'server', brandId }).expect(201)).body.key;
    appKey = (await owner.post('/v1/cdp/sources').send({ name: 'SDK app', platform: 'react_native' }).expect(201)).body.key;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('a server client identifies and tracks; the events are on the new profile', async () => {
    const errors: SdkError[] = [];
    const client = createServerClient({ writeKey: serverKey, endpoint, keyInHeader: true, flushAt: 50, onError: (error) => errors.push(error) });
    const call = { userId: 'sdk-user-1', consent: { analytics: true, marketing: true } };
    await client.identify('sdk-user-1', { email: 'sdk.buyer@example.com', firstName: 'Sana', lastName: 'Q' }, call);
    await client.track('Order Placed', { total: 1200, currency: 'INR' }, call);
    await client.shutdown();
    expect(errors).toEqual([]);
    expect(client.pending).toBe(0);

    const contact = (await asAdmin((db) => db.query<{ id: string; first_name: string }>(`SELECT id, first_name FROM contacts.contacts WHERE tenant_id = $1 AND email = 'sdk.buyer@example.com'`, [LOTUS_ID]))).rows[0];
    expect(contact?.first_name).toBe('Sana');
    const events = (await owner.get(`/v1/contacts/${contact!.id}/events`).expect(200)).body;
    expect(JSON.stringify(events)).toContain('Order Placed');
  });

  it('an app client (key in the body) without consent is only counted; with consent the events are kept', async () => {
    const storage = memoryStorage();
    const client = createClient({ writeKey: appKey, endpoint, platform: 'react_native', storage, flushAt: 50 });
    await client.screen('Home');
    await client.flush();
    await client.consent({ analytics: true, marketing: false });
    await client.screen('Basket');
    await client.track('Added To Cart', { sku: 'A-1' });
    await client.shutdown();

    const rows = (await asAdmin((db) => db.query<{ type: string; name: string | null; anonymous_id: string | null }>(
      `SELECT e.type, e.name, e.anonymous_id FROM cdp.events e JOIN cdp.sources s ON s.id = e.source_id WHERE s.name = 'SDK app' ORDER BY e.received_at`,
    ))).rows;
    expect(rows.map((row) => row.name).sort()).toEqual(['Added To Cart', 'Basket']);
    expect(new Set(rows.map((row) => row.anonymous_id)).size).toBe(1);
    const stats = (await asAdmin((db) => db.query<{ received: number; counted: number }>(
      `SELECT sum(d.received)::int AS received, sum(d.counted)::int AS counted FROM cdp.daily_stats d JOIN cdp.sources s ON s.id = d.source_id WHERE s.name = 'SDK app'`,
    ))).rows[0]!;
    expect(stats).toMatchObject({ received: 3, counted: 1 });
  });
});
