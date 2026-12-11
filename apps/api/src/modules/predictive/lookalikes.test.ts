// M24-03 through the API: a lookalike from the top customers by lifetime value or from a list,
// saved as a list with reasons and holdout figures; too small a seed, no lifetime value, refresh,
// delete, audit, who may and another company.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Lookalike audiences (M24-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let people: PredictPeople;
  const tag = unique();
  let lookalikeId = '';
  let listId = '';

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const lotusHome = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, lotusHome, tag, { count: 200, seed: 31, currency: 'INR', withoutConsent: 10 });
    await owner.post('/v1/predictions/recompute').expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('from the top 10% by lifetime value: a list of the most alike people, with reasons and the holdout check', async () => {
    const created = (await marketer.post('/v1/predictions/lookalikes').send({ name: `Like our best ${tag}`, seed: { kind: 'top_clv', share: 0.1 }, size: 40 }).expect(201)).body;
    lookalikeId = created.id;
    listId = created.listId;
    expect(created).toMatchObject({ name: `Like our best ${tag}`, seed: { kind: 'top_clv', share: 0.1 }, size: 40, members: 40 });
    expect(created.metrics.seed).toBeGreaterThanOrEqual(20);
    expect(created.metrics.heldOut).toBeGreaterThan(0);
    expect(created.metrics.recall).toBeGreaterThanOrEqual(0);
    expect(created.metrics.chance).toBeGreaterThan(0);
    expect(created.metrics.lift === null || typeof created.metrics.lift === 'number').toBe(true);
    expect(created.top).toHaveLength(40);
    expect(created.top[0].similarity).toBeGreaterThanOrEqual(created.top[39].similarity);
    expect(created.top[0].reasons).toEqual(expect.any(Array));
    // Saved as a list: the members are the same people, none of them in the seed, all with profiling consent.
    const list = (await marketer.get(`/v1/lists/${listId}`).expect(200)).body;
    expect(list.name).toBe(`Like our best ${tag}`);
    const members = await asAdmin(async (client) => (await client.query<{ contact_id: string }>('SELECT contact_id FROM segments.list_members WHERE list_id = $1', [listId])).rows.map((row) => row.contact_id));
    expect(new Set(members)).toEqual(new Set(created.top.map((row: { id: string }) => row.id)));
    const seed = await asAdmin(async (client) =>
      (await client.query<{ contact_id: string }>(`SELECT contact_id FROM predict.customer_values WHERE tenant_id = $1 AND spend_12m IS NOT NULL ORDER BY spend_12m DESC, contact_id LIMIT 5`, [LOTUS_ID])).rows.map((row) => row.contact_id),
    );
    expect(members.some((id) => seed.includes(id))).toBe(false);
    expect(members.some((id) => people.noConsent.includes(id))).toBe(false);
    // Listed, and audited on the list.
    const listed = (await marketer.get('/v1/predictions/lookalikes').expect(200)).body;
    expect(listed.items.map((row: { id: string }) => row.id)).toContain(lookalikeId);
    expect(listed.limits).toEqual({ minSeed: 20, maxSize: 5000 });
    const audit = await asAdmin(async (client) => (await client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'contact_list' AND record_id = $1 ORDER BY seq`, [listId])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update']);
  });

  it('a seed under 20 people with profiling consent is refused; bad input is refused', async () => {
    const small = (await owner.post('/v1/lists').send({ name: `Small seed ${tag}` }).expect(201)).body;
    await owner.post(`/v1/lists/${small.id}/members`).send({ contactIds: people.ids.slice(0, 15) }).expect(200);
    const refused = (await owner.post('/v1/predictions/lookalikes').send({ name: `From small ${tag}`, seed: { kind: 'list', id: small.id }, size: 100 }).expect(422)).body;
    expect(refused.error.code).toBe('lookalike_seed_too_small');
    // Nothing was saved.
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM segments.segments WHERE name = $1`, [`From small ${tag}`])).rowCount)).toBe(0);
    await owner.post('/v1/predictions/lookalikes').send({ name: 'x', seed: { kind: 'top_clv', share: 0.5 }, size: 100 }).expect(400);
    await owner.post('/v1/predictions/lookalikes').send({ name: 'x', seed: { kind: 'top_clv', share: 0.1 }, size: 5001 }).expect(400);
    await owner.post('/v1/predictions/lookalikes').send({ name: '', seed: { kind: 'list', id: 'nope' }, size: 10 }).expect(400);
    // A list as seed works once it is big enough.
    await owner.post(`/v1/lists/${small.id}/members`).send({ contactIds: people.ids.slice(15, 40) }).expect(200);
    const fromList = (await owner.post('/v1/predictions/lookalikes').send({ name: `From list ${tag}`, seed: { kind: 'list', id: small.id }, size: 25 }).expect(201)).body;
    expect(fromList).toMatchObject({ seed: { kind: 'list', id: small.id, name: `Small seed ${tag}` }, members: 25 });
    expect(fromList.metrics.seed).toBe(40);
  });

  it('withdrawn profiling consent: hidden at once, and the daily run removes the person from the lookalike and its list (review issue 2)', async () => {
    const before = (await owner.get(`/v1/predictions/lookalikes/${lookalikeId}`).expect(200)).body;
    const leaving = before.top[0].id as string;
    await owner.post(`/v1/contacts/${leaving}/consent`).send({ purpose: 'profiling', status: 'withdrawn', source: 'manual' }).expect(201);
    // Not usable any more: no longer listed even before the run.
    const hidden = (await owner.get(`/v1/predictions/lookalikes/${lookalikeId}`).expect(200)).body;
    expect(hidden.top.map((row: { id: string }) => row.id)).not.toContain(leaving);
    // The daily run (recompute) removes the person from the ranking and from the saved list, audited.
    await owner.post('/v1/predictions/recompute').expect(200);
    const counts = await asAdmin(async (client) => ({
      ranked: (await client.query('SELECT 1 FROM predict.lookalike_members WHERE lookalike_id = $1 AND contact_id = $2', [lookalikeId, leaving])).rowCount,
      listed: (await client.query('SELECT 1 FROM segments.list_members WHERE list_id = $1 AND contact_id = $2', [listId, leaving])).rowCount,
    }));
    expect(counts).toEqual({ ranked: 0, listed: 0 });
    const after = (await owner.get(`/v1/predictions/lookalikes/${lookalikeId}`).expect(200)).body;
    expect(after.members).toBe(39);
    const audit = await asAdmin(async (client) => (await client.query<{ after: { lookalike?: string; removed?: number } }>(`SELECT after FROM audit.entries WHERE record_type = 'contact_list' AND record_id = $1 ORDER BY seq DESC LIMIT 1`, [listId])).rows[0]!.after);
    expect(audit).toMatchObject({ lookalike: 'no_longer_usable_removed', removed: 1 });
  });

  it('refresh ranks again; delete archives the list; both are audited', async () => {
    const refreshed = (await owner.post(`/v1/predictions/lookalikes/${lookalikeId}/refresh`).expect(200)).body;
    expect(refreshed.members).toBe(40);
    await owner.delete(`/v1/predictions/lookalikes/${lookalikeId}`).expect(204);
    await owner.get(`/v1/predictions/lookalikes/${lookalikeId}`).expect(404);
    await owner.post(`/v1/predictions/lookalikes/${lookalikeId}/refresh`).expect(404);
    const list = (await owner.get(`/v1/lists/${listId}`).expect(200)).body;
    expect(list.status).toBe('archived');
    const audit = await asAdmin(async (client) => (await client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'contact_list' AND record_id = $1 ORDER BY seq`, [listId])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update', 'update', 'update', 'archive', 'delete']);
  });

  it('who may: segments:edit and scores:view; another company sees nothing and has no lifetime value to start from', async () => {
    await viewer.get('/v1/predictions/lookalikes').expect(403);
    await viewer.post('/v1/predictions/lookalikes').send({ name: 'x', seed: { kind: 'top_clv', share: 0.1 }, size: 10 }).expect(403);
    const theirs = (await desert.get('/v1/predictions/lookalikes').expect(200)).body;
    expect(theirs.items).toEqual([]);
    await desert.post('/v1/predictions/recompute').expect(200);
    const refused = (await desert.post('/v1/predictions/lookalikes').send({ name: `Desert ${tag}`, seed: { kind: 'top_clv', share: 0.2 }, size: 10 }).expect(409)).body;
    expect(refused.error.code).toBe('lookalike_needs_clv');
    const ours = (await owner.get('/v1/predictions/lookalikes').expect(200)).body.items[0];
    await desert.get(`/v1/predictions/lookalikes/${ours.id}`).expect(404);
    await desert.post('/v1/predictions/lookalikes').send({ name: `Desert ${tag}`, seed: { kind: 'list', id: ours.listId }, size: 10 }).expect(400);
  });
});
