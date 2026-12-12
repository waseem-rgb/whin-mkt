// M28-03 through the API: audience and geo lift tests (Draft → Running → Ended), the split into two
// static lists, results with intervals and honest "not enough data", permissions, brands and audit.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

describe('M28-03 incrementality: geo and audience holdouts', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const fixture = new AttributionFixture();
  const tag = Math.random().toString(36).slice(2, 8);
  let brand: string;
  const listId = randomUUID();
  const people: string[] = [];
  const cityA = `M28 Testpur ${tag}`;
  const cityB = `M28 Controlpur ${tag}`;
  const tests: string[] = [];
  const lists: string[] = [listId];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await fixture.start();
    brand = await fixture.brand(`M28 lift ${tag}`);
    await asAdmin(async (client) => {
      await client.query(`INSERT INTO segments.segments (id, tenant_id, kind, name, brand_id) VALUES ($1, $2, 'list', $3, $4)`, [listId, LOTUS_ID, `M28 lift audience ${tag}`, brand]);
      for (let i = 0; i < 1200; i++) people.push(await fixture.person(client, brand, { city: i % 2 ? cityA : cityB }));
      await client.query(`INSERT INTO segments.list_members (tenant_id, list_id, contact_id) SELECT $1, $2, unnest($3::uuid[])`, [LOTUS_ID, listId, people]);
      await client.query(`UPDATE segments.segments SET member_count = $2 WHERE id = $1`, [listId, people.length]);
    });
  }, 180_000);

  afterAll(async () => {
    await fixture.cleanUp(async (client) => {
      await client.query(`DELETE FROM attribution.lift_tests WHERE id = ANY($1::uuid[])`, [tests]);
      const made = (await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE tenant_id = $1 AND name LIKE $2`, [LOTUS_ID, `M28 lift%${tag}%`])).rows.map((row) => row.id);
      await client.query(`DELETE FROM segments.list_members WHERE list_id = ANY($1::uuid[])`, [[...lists, ...made]]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[...lists, ...made]]);
      await client.query(`DELETE FROM contacts.events WHERE contact_id = ANY($1::uuid[]) AND type IN ('purchase', 'purchase_refunded')`, [people]).catch(() => undefined);
    });
    await app?.close();
  });

  it('an audience test splits the list into a treatment list and a holdout list, and proves a real lift', async () => {
    await viewer.post('/v1/attribution/lift-tests').send({ brandId: brand, name: 'x', kind: 'audience', sourceId: listId }).expect(403);
    const made = (await owner.post('/v1/attribution/lift-tests').send({ brandId: brand, name: `M28 lift Diwali ${tag}`, kind: 'audience', metric: 'purchases', sourceId: listId, holdoutPct: 20 }).expect(201)).body;
    tests.push(made.id);
    expect(made).toMatchObject({ status: 'draft', kind: 'audience', holdoutPct: 20, sourceName: `M28 lift audience ${tag}`, canEdit: true });
    await owner.put(`/v1/attribution/lift-tests/${made.id}`).send({ holdoutPct: 60 }).expect(400);
    expect((await owner.get(`/v1/attribution/lift-tests/${made.id}/results`).expect(200)).body.status).toBe('not_started');
    const started = (await owner.post(`/v1/attribution/lift-tests/${made.id}/start`).expect(200)).body;
    expect(started.status).toBe('running');
    expect((await owner.put(`/v1/attribution/lift-tests/${made.id}`).send({ name: 'changed' }).expect(409)).body.error.code).toBe('lift_not_draft');
    await owner.delete(`/v1/attribution/lift-tests/${made.id}`).expect(409);
    const arms = await asAdmin(async (client) => (await client.query<{ arm: string; contact_id: string }>(`SELECT arm, contact_id FROM attribution.lift_members WHERE test_id = $1`, [made.id])).rows);
    expect(arms).toHaveLength(1200);
    const holdout = arms.filter((row) => row.arm === 'holdout').map((row) => row.contact_id);
    const treatment = arms.filter((row) => row.arm === 'treatment').map((row) => row.contact_id);
    expect(holdout.length / 1200).toBeGreaterThan(0.15);
    expect(holdout.length / 1200).toBeLessThan(0.25);
    const listed = await asAdmin(async (client) => (await client.query<{ id: string; name: string; n: number }>(`SELECT s.id, s.name, (SELECT count(*)::int FROM segments.list_members m WHERE m.list_id = s.id) AS n FROM segments.segments s WHERE s.id = ANY($1::uuid[]) ORDER BY s.name`, [[started.treatmentListId, started.holdoutListId]])).rows);
    expect(listed.map((row) => [row.name, row.n])).toEqual([
      [`M28 lift Diwali ${tag} · holdout`, holdout.length],
      [`M28 lift Diwali ${tag} · treatment`, treatment.length],
    ]);
    // Ten days on: 20% of the treatment bought, 5% of the holdout.
    await asAdmin(async (client) => {
      await client.query(`UPDATE attribution.lift_tests SET started_at = now() - interval '10 days' WHERE id = $1`, [made.id]);
      for (const [i, person] of treatment.entries()) if (i % 5 === 0) await fixture.purchase(client, person, fixture.ago(5), '1000');
      for (const [i, person] of holdout.entries()) if (i % 20 === 0) await fixture.purchase(client, person, fixture.ago(5), '1000');
      // Before the test: never counted.
      await fixture.purchase(client, holdout[1]!, fixture.ago(20), '1000');
      // A refund in the window: the revenue is net of it; the person still bought.
      await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, 'purchase_refunded', $3, 'web', '{}', 'test', 400, 'INR')`, [LOTUS_ID, treatment[0], fixture.ago(4)]);
    });
    const results = (await viewer.get(`/v1/attribution/lift-tests/${made.id}/results`).expect(200)).body;
    expect(results.status).toBe('measured');
    const audience = results.audience;
    expect(audience.verdict).toBe('proven');
    expect(audience.treatment.converters).toBe(Math.ceil(treatment.length / 5));
    expect(audience.holdout.converters).toBe(Math.ceil(holdout.length / 20));
    expect(audience.difference.low).toBeGreaterThan(0);
    expect(audience.treatment.revenuePerPerson).toBeCloseTo((Math.ceil(treatment.length / 5) * 1000 - 400) / treatment.length, 6);
    const ended = (await owner.post(`/v1/attribution/lift-tests/${made.id}/end`).expect(200)).body;
    expect(ended.status).toBe('ended');
    await owner.post(`/v1/attribution/lift-tests/${made.id}/end`).expect(409);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'lift_test' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, made.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'update', 'update']);
  });

  it('a geo test scales the control cities on the pre-period and gives the lift with a 95% interval', async () => {
    const options = (await owner.get('/v1/attribution/lift-tests').expect(200)).body.options;
    expect(options.cities.map((city: { city: string }) => city.city)).toEqual(expect.arrayContaining([cityA, cityB]));
    expect((await owner.post('/v1/attribution/lift-tests').send({ brandId: brand, name: 'overlap', kind: 'geo', testCities: [cityA], controlCities: [cityA.toUpperCase()] }).expect(400)).body.error.fields[0].code).toBe('lift_cities_overlap');
    // Fresh cities and people, so the audience test's purchases do not count here.
    const cityC = `M28 Geotest ${tag}`;
    const cityD = `M28 Geocontrol ${tag}`;
    const inA: string[] = [];
    const inB: string[] = [];
    await asAdmin(async (client) => {
      for (let i = 0; i < 40; i++) inA.push(await fixture.person(client, brand, { city: cityC }));
      for (let i = 0; i < 40; i++) inB.push(await fixture.person(client, brand, { city: cityD }));
    });
    people.push(...inA, ...inB);
    const made = (await owner.post('/v1/attribution/lift-tests').send({ brandId: brand, name: `M28 lift geo ${tag}`, kind: 'geo', testCities: [cityC], controlCities: [cityD], preDays: 28 }).expect(201)).body;
    tests.push(made.id);
    await owner.post(`/v1/attribution/lift-tests/${made.id}/start`).expect(200);
    await asAdmin(async (client) => {
      await client.query(`UPDATE attribution.lift_tests SET started_at = now() - interval '14 days' WHERE id = $1`, [made.id]);
      let a = 0;
      let b = 0;
      // Pre-period (days 15–40 ago): 3 a day in the test city, 2 in the control city. Test (days 1–13): 6 and 2.
      for (let day = 15; day <= 40; day++) {
        for (let n = 0; n < 3; n++) await fixture.purchase(client, inA[a++ % inA.length]!, fixture.ago(day), '500');
        for (let n = 0; n < 2; n++) await fixture.purchase(client, inB[b++ % inB.length]!, fixture.ago(day), '500');
      }
      for (let day = 1; day <= 13; day++) {
        for (let n = 0; n < 6; n++) await fixture.purchase(client, inA[a++ % inA.length]!, fixture.ago(day), '500');
        for (let n = 0; n < 2; n++) await fixture.purchase(client, inB[b++ % inB.length]!, fixture.ago(day), '500');
      }
    });
    const geo = (await owner.get(`/v1/attribution/lift-tests/${made.id}/results`).expect(200)).body.geo;
    expect(geo.verdict).toBe('proven');
    expect(geo.preDays).toBe(28);
    expect(geo.counterfactual).toBeCloseTo((geo.testPre / geo.controlPre) * geo.controlDuring, 6);
    expect(geo.lift.low).toBeGreaterThan(0);
    expect(geo.relative.estimate).toBeGreaterThan(0.5);
  });

  it('says what is missing for a geo test with no data, and keeps brands apart', async () => {
    const made = (await owner.post('/v1/attribution/lift-tests').send({ brandId: brand, name: `M28 lift empty ${tag}`, kind: 'geo', testCities: ['Nowhere-x'], controlCities: ['Nowhere-y'] }).expect(201)).body;
    tests.push(made.id);
    await owner.post(`/v1/attribution/lift-tests/${made.id}/start`).expect(200);
    const geo = (await owner.get(`/v1/attribution/lift-tests/${made.id}/results`).expect(200)).body.geo;
    expect(geo.verdict).toBe('not_enough_data');
    expect(geo.missing.map((item: { what: string }) => item.what)).toEqual(['test_days', 'pre_outcomes']);
    // Agency is not assigned to this brand: the test does not exist for them.
    expect((await agency.get('/v1/attribution/lift-tests').expect(200)).body.items.some((item: { id: string }) => item.id === made.id)).toBe(false);
    await agency.get(`/v1/attribution/lift-tests/${made.id}/results`).expect(404);
    await owner.post(`/v1/attribution/lift-tests/${made.id}/end`).expect(200);
    await owner.delete(`/v1/attribution/lift-tests/${made.id}`).expect(204);
    tests.pop();
  });
});
