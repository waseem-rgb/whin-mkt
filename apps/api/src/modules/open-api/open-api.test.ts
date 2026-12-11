// M22-09: the public API v1 with scoped keys, and its read-only GraphQL.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { permissionsOf } from '../identity/permissions.js';
import { DESERT_BLOOM_ID, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ApiKeysService, scopesFor } from './api-keys.service.js';

const ALL = ['contacts:read', 'contacts:write', 'events:write', 'segments:read', 'campaigns:read'];

describe('M22-09 public API v1', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let full: string;
  let fullId: string;
  let readOnly: string;

  const api = () => request(app.getHttpServer());
  const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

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

  it('Settings › API keys: integrations:manage makes a key (shown once, only its hash kept), scoped to the maker’s role', async () => {
    await marketer.post('/v1/api-keys').send({ name: 'Nope', scopes: ['contacts:read'] }).expect(403);
    await viewer.get('/v1/api-keys').expect(403);
    const bad = (await owner.post('/v1/api-keys').send({ name: '', scopes: ['contacts:delete'], days: 7, perMinute: 5 }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['days', 'name', 'perMinute', 'scopes']);
    const made = (await owner.post('/v1/api-keys').send({ name: 'Website sync', scopes: ALL, days: 90, perMinute: 600 }).expect(201)).body;
    full = made.key;
    fullId = made.item.id;
    expect(full).toMatch(/^whapi_[A-Za-z0-9_-]{43}$/);
    expect(made.item).toMatchObject({ name: 'Website sync', prefix: full.slice(0, 12), scopes: ALL, perMinute: 600, status: 'active', calls: 0 });
    readOnly = (await owner.post('/v1/api-keys').send({ name: 'Reporting', scopes: ['contacts:read'], days: 30 }).expect(201)).body.key;
    const listed = (await owner.get('/v1/api-keys').expect(200)).body;
    expect(JSON.stringify(listed)).not.toContain(full);
    expect(listed.scopes).toEqual(ALL);
    const stored = (await asAdmin((db) => db.query(`SELECT key_hash FROM integrations.api_keys WHERE id = $1`, [fullId]))).rows[0];
    expect(stored.key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(full);
    // A role gives only what it has: a viewer's role could give read scopes only.
    expect(scopesFor(permissionsOf('viewer'))).toEqual(['contacts:read', 'segments:read', 'campaigns:read'].filter((scope) => permissionsOf('viewer').includes(scope === 'contacts:read' ? 'contacts:view' : scope === 'segments:read' ? 'segments:view' : 'campaigns:view')));
    const audit = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'api_key' AND action = 'create'`, [LOTUS_ID]))).rows[0].n;
    expect(audit).toBeGreaterThanOrEqual(2);
  });

  it('the key in the Authorization header only: none, a cookie, an unknown key → 401', async () => {
    const none = await api().get('/v1/open/contacts').expect(401);
    expect(none.body.error.code).toBe('api_key_invalid');
    expect(none.headers['www-authenticate']).toContain('Bearer');
    await owner.get('/v1/open/contacts').expect(401);
    await api().get('/v1/open/contacts').set(bearer(`whapi_${'x'.repeat(43)}`)).expect(401);
    await api().get('/v1/open/contacts').set({ authorization: full }).expect(401);
  });

  it('contacts: cursor pages, one contact, another company’s is not found; a missing scope is 403', async () => {
    const first = (await api().get('/v1/open/contacts?limit=2').set(bearer(readOnly)).expect(200)).body;
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    expect(Object.keys(first.items[0]).sort()).toEqual(['city', 'companyName', 'consents', 'country', 'createdAt', 'custom', 'displayName', 'email', 'firstName', 'id', 'lastName', 'phone', 'source', 'status', 'tags', 'updatedAt']);
    const second = (await api().get(`/v1/open/contacts?limit=2&cursor=${first.nextCursor}`).set(bearer(readOnly)).expect(200)).body;
    expect(second.items.map((item: { id: string }) => item.id)).not.toContain(first.items[0].id);
    expect((await api().get(`/v1/open/contacts/${first.items[0].id}`).set(bearer(readOnly)).expect(200)).body.id).toBe(first.items[0].id);
    const desert = (await asAdmin((db) => db.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 LIMIT 1`, [DESERT_BLOOM_ID]))).rows[0].id;
    await api().get(`/v1/open/contacts/${desert}`).set(bearer(readOnly)).expect(404);
    expect((await api().put('/v1/open/contacts').set(bearer(readOnly)).send({ email: 'x@example.test' }).expect(403)).body.error.code).toBe('api_scope_missing');
    await api().get('/v1/open/segments').set(bearer(readOnly)).expect(403);
  });

  it('create or update a contact by email; add a purchase; writes are audited as the maker and on the key', async () => {
    const made = await api().put('/v1/open/contacts').set(bearer(full)).send({ email: 'Quillon.Apiwright@example.test', firstName: 'Quillon', lastName: 'Apiwright' }).expect(201);
    expect(made.body).toMatchObject({ created: true, contact: { email: 'quillon.apiwright@example.test', firstName: 'Quillon', source: 'api' } });
    const again = await api().put('/v1/open/contacts').set(bearer(full)).send({ email: 'quillon.apiwright@example.test', city: 'Pune' }).expect(200);
    expect(again.body).toMatchObject({ created: false, contact: { id: made.body.contact.id, city: 'Pune', firstName: 'Quillon' } });
    await api().put('/v1/open/contacts').set(bearer(full)).send({ firstName: 'No email' }).expect(400);
    const id = made.body.contact.id;
    const event = (await api().post(`/v1/open/contacts/${id}/events`).set(bearer(full)).send({ type: 'purchase', amount: { amount: '1500.00', currency: 'INR' }, summary: { orderNumber: 'API-1' } }).expect(201)).body;
    expect(event.id).toBeTruthy();
    const kept = (await asAdmin((db) => db.query(`SELECT type, source, amount::numeric(16,2)::text AS amount FROM contacts.events WHERE id = $1`, [event.id]))).rows[0];
    expect(kept).toEqual({ type: 'purchase', source: 'api', amount: '1500.00' });
    // A key cannot pass a contact or an event off as a connector's: the source is always "api".
    const posing = await api().put('/v1/open/contacts').set(bearer(full)).send({ email: 'posing.as.shopify@example.test', source: 'shopify' }).expect(201);
    expect(posing.body.contact.source).toBe('api');
    await api().put('/v1/open/contacts').set(bearer(full)).send({ email: 'posing.as.shopify@example.test', source: 'hubspot' }).expect(200);
    expect((await asAdmin((db) => db.query(`SELECT source FROM contacts.contacts WHERE id = $1`, [posing.body.contact.id]))).rows[0].source).toBe('api');
    const posed = (await api().post(`/v1/open/contacts/${id}/events`).set(bearer(full)).send({ type: 'purchase', source: 'stripe', amount: { amount: '10.00', currency: 'INR' } }).expect(201)).body;
    expect((await asAdmin((db) => db.query(`SELECT source FROM contacts.events WHERE id = $1`, [posed.id]))).rows[0].source).toBe('api');
    const owners = (await asAdmin((db) => db.query(`SELECT a.actor_id, u.email FROM audit.entries a JOIN identity.users u ON u.id = a.actor_id WHERE a.tenant_id = $1 AND a.record_type = 'contact' AND a.record_id = $2 AND a.action = 'create'`, [LOTUS_ID, id]))).rows;
    expect(owners.every((row) => row.email === LOTUS_OWNER)).toBe(true);
    const onKey = (await asAdmin((db) => db.query(`SELECT after->>'call' AS call FROM audit.entries WHERE tenant_id = $1 AND record_type = 'api_key' AND record_id = $2 AND action = 'receive' ORDER BY seq`, [LOTUS_ID, fullId]))).rows.map((row) => row.call);
    expect(onKey).toEqual(['PUT /v1/open/contacts (create)', 'PUT /v1/open/contacts (update)', 'POST /v1/open/contacts/:id/events', 'PUT /v1/open/contacts (create)', 'PUT /v1/open/contacts (update)', 'POST /v1/open/contacts/:id/events']);
    const calls = (await asAdmin((db) => db.query(`SELECT calls::int AS n, last_used_at FROM integrations.api_keys WHERE id = $1`, [fullId]))).rows[0];
    expect(calls.n).toBeGreaterThanOrEqual(4);
    expect(calls.last_used_at).not.toBeNull();
  });

  it('segments and campaigns', async () => {
    const segments = (await api().get('/v1/open/segments').set(bearer(full)).expect(200)).body.items;
    expect(Array.isArray(segments)).toBe(true);
    const lists = (await api().get('/v1/open/segments?kind=list').set(bearer(full)).expect(200)).body.items;
    expect(lists.every((item: { kind: string }) => item.kind === 'list')).toBe(true);
    const campaigns = (await api().get('/v1/open/campaigns').set(bearer(full)).expect(200)).body.items;
    expect(Array.isArray(campaigns)).toBe(true);
  });

  it('GraphQL: read-only, depth and cost limits, the same scopes; the schema is published', async () => {
    const gql = (key: string, query: string, variables?: Record<string, unknown>) => api().post('/v1/open/graphql').set(bearer(key)).send({ query, variables });
    const ok = (await gql(full, 'query Home { people: contacts(first: 2) { items { id email __typename } nextCursor } segments { name } __typename }').expect(200)).body;
    expect(ok.data.people.items).toHaveLength(2);
    expect(ok.data.people.items[0].__typename).toBe('Contact');
    expect(ok.data.__typename).toBe('Query');
    expect(Array.isArray(ok.data.segments)).toBe(true);
    const id = ok.data.people.items[0].id;
    expect((await gql(full, 'query One($id: ID!) { contact(id: $id) { id consents { purpose status } } }', { id }).expect(200)).body.data.contact.id).toBe(id);
    expect((await gql(full, '{ contact(id: "00000000-0000-4000-8000-000000000000") { id } }').expect(200)).body).toMatchObject({ data: { contact: null }, errors: [{ extensions: { code: 'not_found' } }] });
    expect((await gql(full, 'mutation { contacts { items { id } } }').expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_READ_ONLY');
    expect((await gql(full, '{ contacts { items { consents { purpose { x } } } } }').expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_DEPTH_LIMIT');
    const wide = '(first: 100) { items { id email phone city country tags firstName lastName displayName companyName source status createdAt updatedAt consents { purpose status } } }';
    expect((await gql(full, `{ a: contacts${wide} b: contacts${wide} }`).expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_COST_LIMIT');
    expect((await gql(full, '{ contacts { items { password } } }').expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect((await gql(full, '{ __schema { types { name } } }').expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect((await gql(full, '{ ...F } fragment F on Query { segments { id } }').expect(400)).body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect((await gql(readOnly, '{ segments { id } }').expect(403)).body.errors[0].extensions.code).toBe('api_scope_missing');
    await api().post('/v1/open/graphql').send({ query: '{ segments { id } }' }).expect(401);
    const schema = await api().get('/v1/open/graphql/schema').expect(200);
    expect(schema.headers['content-type']).toContain('text/plain');
    expect(schema.text).toContain('type Contact {');
    expect(schema.text).toContain('contacts(first: Int, after: String, q: String): ContactPage');
  });

  it('a key acts with its maker’s role today: a demoted maker’s key loses what the role lost', async () => {
    const person = (await asAdmin((db) => db.query(`SELECT u.id, u.name FROM identity.users u WHERE u.email = $1`, [LOTUS_MARKETER]))).rows[0];
    const company = { tenantId: LOTUS_ID, role: 'marketer' as const, userId: person.id, userName: person.name, permissions: permissionsOf('marketer'), brandIds: null };
    const { key } = await app.get(Database).inTenant(LOTUS_ID, (client) => app.get(ApiKeysService).insert(client, company, { name: 'Marketer key', scopes: ['contacts:read', 'contacts:write'], days: 30, perMinute: 120 }));
    await api().put('/v1/open/contacts').set(bearer(key)).send({ email: 'quillon.apiwright@example.test', city: 'Nashik' }).expect(200);
    await asAdmin((db) => db.query(`UPDATE identity.memberships SET role = 'viewer' WHERE user_id = $1`, [person.id]));
    try {
      expect((await api().put('/v1/open/contacts').set(bearer(key)).send({ email: 'quillon.apiwright@example.test', city: 'Thane' }).expect(403)).body.error.code).toBe('api_scope_missing');
      // A Viewer cannot open people's records either, so reading contacts stops too.
      await api().get('/v1/open/contacts?limit=1').set(bearer(key)).expect(403);
    } finally {
      await asAdmin((db) => db.query(`UPDATE identity.memberships SET role = 'marketer' WHERE user_id = $1`, [person.id]));
    }
  });

  it('over the key’s per-minute limit → 429 with Retry-After; revoked or expired → 401', async () => {
    const slow = (await owner.post('/v1/api-keys').send({ name: 'Slow', scopes: ['segments:read'], days: 30, perMinute: 60 }).expect(201)).body;
    for (let i = 0; i < 60; i += 1) await api().get('/v1/open/segments').set(bearer(slow.key)).expect(200);
    const over = await api().get('/v1/open/segments').set(bearer(slow.key)).expect(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    await owner.delete(`/v1/api-keys/${slow.item.id}`).expect(200);
    await api().get('/v1/open/segments').set(bearer(slow.key)).expect(401);
    await owner.delete(`/v1/api-keys/${slow.item.id}`).expect(409);
    expect((await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'api_key' AND record_id = $2 AND action = 'revoke'`, [LOTUS_ID, slow.item.id]))).rows[0].n).toBe(1);
    await asAdmin((db) => db.query(`UPDATE integrations.api_keys SET expires_at = now() - interval '1 minute' WHERE key_hash = encode(sha256($1::bytea), 'hex')`, [readOnly]));
    await api().get('/v1/open/contacts').set(bearer(readOnly)).expect(401);
    expect((await owner.get('/v1/api-keys').expect(200)).body.items.find((item: { name: string }) => item.name === 'Reporting').status).toBe('expired');
  });
});
