// M22-10: the marketplace: browse connectors and partner apps; install an app with consent to its
// scopes (a scoped API key, shown once); uninstall revokes it.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { PROVIDERS } from '../integrations/hub/catalogue.js';

describe('M22-10 marketplace', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'integrations:api-key:%' OR key LIKE 'integrations:open-ip:%'`));
    await app?.close();
  });

  it('lists every connector and partner app with what it reads and writes, where, and its status', async () => {
    const items = (await viewer.get('/v1/marketplace').expect(200)).body.items;
    expect(items.filter((item: { kind: string }) => item.kind === 'connector')).toHaveLength(PROVIDERS.length);
    const shopify = items.find((item: { id: string }) => item.id === 'shopify');
    expect(shopify).toMatchObject({ kind: 'connector', category: 'store', publisher: 'WHIN-MKT', location: expect.any(String) });
    expect(shopify.reads).toEqual(expect.arrayContaining(['customers', 'orders']));
    expect(['installed', 'available']).toContain(shopify.status);
    const lens = items.find((item: { id: string }) => item.id === 'loyalty_lens');
    expect(lens).toMatchObject({ kind: 'app', status: 'available', scopes: ['contacts:read', 'segments:read'], reads: ['contacts:read', 'segments:read'], writes: [], location: 'india' });
    expect(items.find((item: { id: string }) => item.id === 'sheet_bridge').status).toBe('coming_soon');
  });

  it('installing needs integrations:manage and consent to exactly the app’s scopes; the key is scoped and shown once', async () => {
    await viewer.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read', 'segments:read'] }).expect(403);
    await marketer.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read', 'segments:read'] }).expect(403);
    const partial = (await owner.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read'] }).expect(400)).body;
    expect(partial.error.fields[0].field).toBe('consent');
    await owner.post('/v1/marketplace/apps/sheet_bridge/install').send({ consent: ['contacts:read', 'contacts:write'] }).expect(409);
    await owner.post('/v1/marketplace/apps/nope/install').send({ consent: [] }).expect(404);

    const installed = (await owner.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['segments:read', 'contacts:read'] }).expect(201)).body;
    expect(installed.key).toMatch(/^whapi_/);
    expect(installed.apiKey).toMatchObject({ name: 'Loyalty Lens (app)', scopes: ['contacts:read', 'segments:read'] });
    expect(installed.item).toMatchObject({ status: 'installed', installedBy: expect.any(String) });
    await owner.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read', 'segments:read'] }).expect(409);

    // The app's key works within its scopes only.
    const call = (path: string) => request(app.getHttpServer()).get(path).set('authorization', `Bearer ${installed.key}`);
    await call('/v1/open/segments').expect(200);
    await call('/v1/open/contacts?limit=1').expect(200);
    await call('/v1/open/campaigns').expect(403);
    expect(JSON.stringify((await owner.get('/v1/api-keys').expect(200)).body)).not.toContain(installed.key);

    // Uninstall revokes it; both are audited.
    await marketer.delete('/v1/marketplace/apps/loyalty_lens').expect(403);
    expect((await owner.delete('/v1/marketplace/apps/loyalty_lens').expect(200)).body.item.status).toBe('available');
    await call('/v1/open/segments').expect(401);
    await owner.delete('/v1/marketplace/apps/loyalty_lens').expect(409);
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'marketplace_app' ORDER BY seq`, [LOTUS_ID]))).rows.map((row) => row.action);
    expect(audit.slice(-2)).toEqual(['create', 'delete']);
    expect((await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'api_key' AND action = 'revoke' AND record_label = 'Loyalty Lens (app)'`, [LOTUS_ID]))).rows[0].n).toBeGreaterThanOrEqual(1);

    // It can be installed again (a new key).
    const again = (await owner.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read', 'segments:read'] }).expect(201)).body;
    expect(again.key).not.toBe(installed.key);
    await owner.delete('/v1/marketplace/apps/loyalty_lens').expect(200);
  });
  it('an app that processes data outside the company’s region is refused unless the company allows it (review issue 8)', async () => {
    await asAdmin((db) => db.query('UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1', [LOTUS_ID]));
    try {
      // Review Relay processes data in the EU; Lotus Retail keeps its data in India.
      const refused = (await owner.post('/v1/marketplace/apps/review_relay/install').send({ consent: ['contacts:read', 'events:write'] }).expect(409)).body;
      expect(refused.error.code).toBe('marketplace_region_not_allowed');
      expect(refused.error.message).toMatch(/outside your company's data region/);
      // Loyalty Lens processes data in India: allowed.
      await owner.post('/v1/marketplace/apps/loyalty_lens/install').send({ consent: ['contacts:read', 'segments:read'] }).expect(201);
      await owner.delete('/v1/marketplace/apps/loyalty_lens').expect(200);
    } finally {
      await asAdmin((db) => db.query('UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1', [LOTUS_ID]));
    }
    await owner.post('/v1/marketplace/apps/review_relay/install').send({ consent: ['contacts:read', 'events:write'] }).expect(201);
    await owner.delete('/v1/marketplace/apps/review_relay').expect(200);
  });
});
