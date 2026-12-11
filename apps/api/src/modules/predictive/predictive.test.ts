// M24 through the API: lifetime value (fitted with its holdout figures, or refused with what is
// missing), values per person with profiling consent only, recompute, the daily job, who may do what,
// another company's data and erasure.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { inCompany, type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { Database } from '../../database/database.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { PredictiveService } from './predictive.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DAY = 86_400_000;

describe('Predictive 2 (M24)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let predictive: PredictiveService;
  let lotusHome = '';
  let people: PredictPeople;
  const tag = unique();
  const started = new Date();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    predictive = app.get(PredictiveService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    lotusHome = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, lotusHome, tag, { count: 260, seed: 24, currency: 'INR', withoutConsent: 10, products: ['Kurta', 'Dupatta', 'Silk Saree', 'Blouse', 'Bag', 'Scarf'], coupons: true });
  });

  afterAll(async () => {
    await app.close();
  });

  // ------------------------------------------------------------------ M24-01 lifetime value
  it('with too little data the model refuses, says what is missing and writes no values', async () => {
    const body = (await desert.post('/v1/predictions/recompute').expect(200)).body;
    expect(body.models.clv).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_customers', need: 50 } });
    expect(body.models.clv.metrics).toBeNull();
    // M24-02: each kind refuses on its own, with what is missing.
    expect(body.models.next_purchase).toMatchObject({ outcome: 'refused', refusal: { code: expect.any(String), need: expect.any(Number) } });
    expect(body.models.discount).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_discounted_purchases', need: 10 } });
    expect(body.clv.bands).toEqual({ top: 0, middle: 0, low: 0 });
    const desertId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.companies WHERE display_name ILIKE 'Desert%'`)).rows[0]!.id);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE tenant_id = $1`, [desertId])).rowCount)).toBe(0);
    // An unchanged refusal is re-checked, not a new version each day.
    const again = (await desert.post('/v1/predictions/recompute').expect(200)).body;
    expect(again.models.clv.version).toBe(body.models.clv.version);
  });

  it('lifetime value: BG/NBD + Gamma-Gamma fitted on purchases of people with profiling consent, with holdout figures', async () => {
    const body = (await owner.post('/v1/predictions/recompute').expect(200)).body;
    expect(body.currency).toBe('INR');
    const model = body.models.clv;
    expect(model).toMatchObject({ outcome: 'fitted', trigger: expect.stringMatching(/first|manual/), currency: 'INR', refusal: null });
    expect(model.metrics.customers).toBeGreaterThanOrEqual(240);
    expect(model.metrics.repeatBuyers).toBeGreaterThanOrEqual(10);
    const holdout = model.metrics.holdout;
    expect(holdout).toMatchObject({ days: 180, cutoff: new Date(started.getTime() - 180 * DAY).toISOString().slice(0, 10) });
    expect(holdout.customers).toBeGreaterThan(50);
    expect(typeof holdout.mae).toBe('number');
    expect(typeof holdout.baselineMae).toBe('number');
    expect(holdout.actualPurchases).toBeGreaterThan(0);
    expect(holdout.predictedSpend).toMatch(/^\d+\.\d{2}$/);
    // Bands: top 20%, bottom 30%.
    const { top, middle, low } = body.clv.bands;
    // Everyone the model learnt from has a band; a usable person whose first purchase is today (an
    // earlier test file may add one) is not learnt from (no time as a customer yet) but still gets a value.
    const firstToday = await asAdmin(async (client) =>
      (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM predict.customer_values v WHERE v.tenant_id = $1 AND v.clv_band IS NOT NULL AND (v.clv_inputs->>'ageWeeks')::numeric = 0`, [LOTUS_ID])).rows[0]!.n,
    );
    expect(top + middle + low).toBe(model.metrics.customers + firstToday);
    expect(top).toBeGreaterThan(0);
    expect(low).toBeGreaterThan(top);
    expect(body.clv.top).toHaveLength(10);
    expect(Number(body.clv.top[0].spend12m)).toBeGreaterThanOrEqual(Number(body.clv.top[9].spend12m));
    // Money is decimal in the database, never a float.
    const types = await asAdmin(async (client) => (await client.query<{ data_type: string }>(`SELECT data_type FROM information_schema.columns WHERE table_schema = 'predict' AND table_name = 'customer_values' AND column_name = 'spend_12m'`)).rows[0]!.data_type);
    expect(types).toBe('numeric');
    // The fit is audited with its holdout figures.
    const audit = await asAdmin(async (client) => (await client.query<{ after: { outcome: string; metrics: { holdout: unknown } } }>(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'prediction_model' AND record_label LIKE 'clv v%' AND after ? 'outcome' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID])).rows[0]!);
    expect(audit.after.outcome).toBe('fitted');
    expect(audit.after.metrics.holdout).toBeTruthy();
  });

  it('a person’s values: only with profiling consent; another company’s person is not found', async () => {
    const best = (await marketer.get('/v1/predictions').expect(200)).body.clv.top[0].id as string;
    const mine = (await marketer.get(`/v1/predictions/contacts/${best}`).expect(200)).body;
    expect(mine).toMatchObject({ profilingConsent: true, models: { clv: 'fitted' }, clv: { currency: 'INR', band: 'top' } });
    expect(mine.clv.pAlive).toBeGreaterThan(0);
    expect(mine.clv.pAlive).toBeLessThanOrEqual(1);
    expect(mine.clv.spend12m).toMatch(/^\d+\.\d{2}$/);
    expect(mine.clv.inputs).toMatchObject({ x: expect.any(Number), ageWeeks: expect.any(Number) });
    const hidden = people.noConsent[0]!;
    expect((await marketer.get(`/v1/predictions/contacts/${hidden}`).expect(200)).body).toMatchObject({ profilingConsent: false, clv: null, nextPurchase: null, affinity: null, discount: null });
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE contact_id = ANY($1::uuid[])`, [people.noConsent])).rowCount)).toBe(0);
    await desert.get(`/v1/predictions/contacts/${best}`).expect(404);
    await marketer.get('/v1/predictions/contacts/not-a-uuid').expect(404);
  });

  // ------------------------------------------------------------------ M24-02 next purchase, affinity, discount
  it('next purchase, product affinity and discount sensitivity: fitted with holdout figures, per person with reasons', async () => {
    const body = (await marketer.get('/v1/predictions').expect(200)).body;
    const { next_purchase: next, affinity, discount } = body.models;
    expect(next).toMatchObject({ outcome: 'fitted', refusal: null });
    expect(next.metrics.holdout.judged).toBeGreaterThanOrEqual(20);
    expect(next.metrics.holdout.hitRate).toBeGreaterThanOrEqual(0);
    expect(typeof next.metrics.holdout.baselineHitRate).toBe('number');
    expect(affinity).toMatchObject({ outcome: 'fitted' });
    expect(affinity.metrics.products).toBeGreaterThanOrEqual(3);
    expect(affinity.metrics.holdout.judged).toBeGreaterThanOrEqual(20);
    expect(body.affinity.pairs.length).toBeGreaterThan(0);
    expect(body.affinity.pairs[0]).toMatchObject({ a: expect.any(String), b: expect.any(String), customers: expect.any(Number), lift: expect.any(Number) });
    expect(discount).toMatchObject({ outcome: 'fitted' });
    expect(discount.metrics.holdout.auc).toBeGreaterThan(0.5);
    expect(body.discount.bands.high + body.discount.bands.medium + body.discount.bands.low).toBeGreaterThan(0);
    expect(body.nextPurchase.due30 + body.nextPurchase.overdue).toBeGreaterThan(0);
    // A repeat buyer: next purchase window, suggestions with what led to them, discount share.
    const pick = async (where: string) => asAdmin(async (client) => (await client.query<{ contact_id: string }>(`SELECT contact_id FROM predict.customer_values WHERE contact_id = ANY($1::uuid[]) AND ${where} ORDER BY contact_id LIMIT 1`, [people.ids])).rows[0]!.contact_id);
    const repeat = await pick('next_purchase_on IS NOT NULL AND discount_band IS NOT NULL');
    const mine = (await marketer.get(`/v1/predictions/contacts/${repeat}`).expect(200)).body;
    expect(mine.nextPurchase).toMatchObject({ on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), status: expect.stringMatching(/upcoming|overdue/), gapDays: expect.any(Number) });
    expect(mine.nextPurchase.from <= mine.nextPurchase.on && mine.nextPurchase.on <= mine.nextPurchase.to).toBe(true);
    expect(mine.affinity.favourite).toEqual(expect.any(String));
    const suggested = (await marketer.get(`/v1/predictions/contacts/${await pick('jsonb_array_length(affinity) > 0')}`).expect(200)).body;
    expect(suggested.affinity.suggestions[0]).toMatchObject({ product: expect.any(String), because: expect.arrayContaining([expect.any(String)]), lift: expect.any(Number) });
    expect(mine.discount).toMatchObject({ band: expect.stringMatching(/high|medium|low/), purchases: expect.any(Number), discounted: expect.any(Number) });
    // Deal hunters (every third customer) are more often High than the others.
    const bands = await asAdmin(async (client) => (await client.query<{ contact_id: string; discount_band: string }>(`SELECT contact_id, discount_band FROM predict.customer_values WHERE contact_id = ANY($1::uuid[]) AND discount_band IS NOT NULL`, [people.ids])).rows);
    const hunters = new Set(people.ids.filter((_, index) => index % 3 === 0));
    const highShare = (rows: typeof bands) => rows.filter((row) => row.discount_band === 'high').length / Math.max(1, rows.length);
    expect(highShare(bands.filter((row) => hunters.has(row.contact_id)))).toBeGreaterThan(highShare(bands.filter((row) => !hunters.has(row.contact_id))));
  });

  it('who may: Viewers see no predictions; recompute needs scores:train', async () => {
    await viewer.get('/v1/predictions').expect(403);
    await marketer.post('/v1/predictions/recompute').expect(403);
    const overview = (await marketer.get('/v1/predictions').expect(200)).body;
    expect(overview.can).toEqual({ recompute: false, seeContacts: true, lookalikes: true, campaignForecast: true });
  });

  it('one model failing to refit keeps its previous version and does not lose the others (review issue 5)', async () => {
    const models = async () => Object.fromEntries((await asAdmin(async (client) => (await client.query<{ kind: string; version: number }>(`SELECT kind, version FROM predict.value_models WHERE tenant_id = $1 AND status = 'active'`, [LOTUS_ID])).rows)).map((row) => [row.kind, row.version]));
    const before = await models();
    const fit = (predictive as unknown as { fit: (kind: string, data: unknown) => unknown }).fit.bind(predictive);
    const spy = vi.spyOn(predictive as unknown as { fit: (kind: string, data: unknown) => unknown }, 'fit').mockImplementation((kind: string, data: unknown) => {
      if (kind === 'affinity') throw new Error('affinity broke');
      return fit(kind, data);
    });
    try {
      await owner.post('/v1/predictions/recompute').expect(200);
    } finally {
      spy.mockRestore();
    }
    const after = await models();
    expect(after.affinity).toBe(before.affinity);
    expect(after.clv).toBe(before.clv! + 1);
    expect(after.next_purchase).toBe(before.next_purchase! + 1);
    // The values were still written with the kept affinity model.
    const affinityId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM predict.value_models WHERE tenant_id = $1 AND kind = 'affinity' AND status = 'active'`, [LOTUS_ID])).rows[0]!.id);
    const using = await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE tenant_id = $1 AND affinity_model_id = $2`, [LOTUS_ID, affinityId])).rowCount);
    const fitted = (await owner.get('/v1/predictions').expect(200)).body.models.affinity.outcome === 'fitted';
    if (fitted) expect(using).toBeGreaterThan(0);
  });

  it('read, fit, write: the lock is free while fitting; a run whose models changed meanwhile starts again from fresh data (review issue 6)', async () => {
    const database = app.get(Database);
    const original = database.inTenant.bind(database);
    const version = async () => (await asAdmin(async (client) => (await client.query<{ version: number }>(`SELECT version FROM predict.value_models WHERE tenant_id = $1 AND kind = 'clv' AND status = 'active'`, [LOTUS_ID])).rows[0]!.version));
    const before = await version();
    const seen: { lockFree: boolean; written: boolean }[] = [];
    let calls = 0;
    const spy = vi.spyOn(database, 'inTenant').mockImplementation(async (tenantId, work) => {
      calls += 1;
      if (tenantId === LOTUS_ID && calls === 2) {
        // Between the read and the write (the fitting is done): nobody holds the company's lock, and another run changes a model.
        const lockFree = await inCompany(LOTUS_ID, async (client) => (await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':predict:values')) AS ok`)).rows[0]!.ok);
        seen.push({ lockFree, written: (await version()) !== before });
        await asAdmin((client) => client.query(`UPDATE predict.value_models SET checked_at = checked_at + interval '1 second' WHERE tenant_id = $1 AND kind = 'clv' AND status = 'active'`, [LOTUS_ID]));
      }
      return original(tenantId, work as never);
    });
    try {
      await predictive.runCompany(LOTUS_ID, new Date(), 'manual', null);
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([{ lockFree: true, written: false }]);
    // The first write saw the change and stood down; the second attempt (read, fit, write) saved once.
    expect(calls).toBeGreaterThanOrEqual(4);
    expect(await version()).toBe(before + 1);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE tenant_id = $1`, [LOTUS_ID])).rowCount)).toBeGreaterThan(100);
  });

  it('withdrawn profiling consent or erasure removes the person’s values; the daily job runs once a day', async () => {
    const [withdraws, erased] = people.ids.slice(0, 2) as [string, string];
    await owner.post(`/v1/contacts/${withdraws}/consent`).send({ purpose: 'profiling', status: 'withdrawn' }).expect(201);
    const created = (await owner.post('/v1/privacy/requests').send({ contactId: erased, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE contact_id = $1`, [erased])).rowCount)).toBe(0);
    // Values were computed today: not due; a day later it is, and the job key makes it once a day.
    const now = new Date();
    expect(await predictive.due(LOTUS_ID, now)).toBe(false);
    const later = new Date(now.getTime() + DAY + 60_000);
    expect(await predictive.due(LOTUS_ID, later)).toBe(true);
    await predictive.enqueueDue(later);
    await predictive.enqueueDue(later);
    const jobs = await asAdmin(async (client) => (await client.query(`SELECT 1 FROM platform.jobs WHERE tenant_id = $1 AND type = 'predict.values' AND idempotency_key = $2`, [LOTUS_ID, `predict.values:${later.toISOString().slice(0, 10)}`])).rowCount);
    expect(jobs).toBe(1);
    // The run itself (as the job does): the withdrawn person drops out; the model is not refitted within 30 days.
    const before = (await marketer.get('/v1/predictions').expect(200)).body.models.clv.version;
    await predictive.runCompany(LOTUS_ID, later);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.customer_values WHERE contact_id = $1`, [withdraws])).rowCount)).toBe(0);
    expect((await marketer.get('/v1/predictions').expect(200)).body.models.clv.version).toBe(before);
    await asAdmin((client) => client.query(`DELETE FROM platform.jobs WHERE type = 'predict.values'`));
  });
});
