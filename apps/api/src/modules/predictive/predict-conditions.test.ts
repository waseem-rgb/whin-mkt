// M24-07 through the API: a 'prediction' condition in segments (each measure, profiling consent
// only, scores:view to preview or save, segments follow a new run), the same predictions as journey
// conditions, and the Accuracy tab's figures (never a number that was not measured).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { inCompany, type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { evaluate, parseCondition, parseDefinition, predictionFields } from '../journeys/journey-definition.js';
import { roleHas } from '../identity/permissions.js';
import { loadFacts } from '../journeys/journey-facts.js';
import { describeRules } from '../segments/segment-rules-describe.js';
import type { RuleDocument } from '../segments/segment-rules.js';
import { PredictiveService } from './predictive.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const PRODUCTS = ['Kettle', 'Teapot', 'Mug', 'Tray', 'Cosy', 'Spoon'];
const rules = (condition: Record<string, unknown>) => ({ version: 1, root: { op: 'and', rules: [condition] } });

type Values = { contact_id: string; clv_band: string | null; p_alive: string | null; spend_12m: string | null; next_purchase_status: string | null; in_days: number | null; discount_band: string | null; best_channel: string | null; affinity: { product: string }[] | null };

describe('Predictions as segment and journey conditions; accuracy (M24-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
    let desert: request.Agent;
  let people: PredictPeople;
  let brand: string;
  const tag = unique();
  const segmentIds: string[] = [];

  const values = async () =>
    inCompany(LOTUS_ID, async (client) =>
      (
        await client.query<Values>(
          `SELECT contact_id, clv_band, p_alive::text, spend_12m::text, next_purchase_status, (next_purchase_on - (now() AT TIME ZONE 'UTC')::date)::int AS in_days, discount_band, best_channel, affinity
             FROM predict.customer_values WHERE contact_id = ANY($1::uuid[])`,
          [people.ids],
        )
      ).rows,
    );
  /** Saves a segment and returns which of our people are in it. */
  const membersOf = async (condition: Record<string, unknown>) => {
    const made = (await marketer.post('/v1/segments').send({ name: `Prediction ${tag} ${segmentIds.length}`, rules: rules(condition) }).expect(201)).body;
    segmentIds.push(made.id);
    return new Set(await asAdmin(async (client) => (await client.query<{ contact_id: string }>(`SELECT contact_id FROM segments.memberships WHERE segment_id = $1 AND contact_id = ANY($2::uuid[])`, [made.id, people.ids])).rows.map((row) => row.contact_id)));
  };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, brand, tag, { count: 160, seed: 71, currency: 'INR', withoutConsent: 6, products: PRODUCTS, coupons: true });
    await owner.post('/v1/predictions/recompute').expect(200);
  });

  afterAll(async () => {
    await asAdmin((client) => client.query(`UPDATE segments.segments SET status = 'archived' WHERE id = ANY($1::uuid[])`, [segmentIds]));
    await app.close();
  });

  it('each measure matches exactly the people whose prediction fits, never anyone without profiling consent', async () => {
    const rows = await values();
    const consented = rows.filter((row) => !people.noConsent.includes(row.contact_id));
    const expectSame = (got: Set<string>, want: Values[]) => {
      expect([...got].sort()).toEqual(want.map((row) => row.contact_id).sort());
      for (const id of people.noConsent) expect(got.has(id)).toBe(false);
    };
    const top = consented.filter((row) => row.clv_band === 'top');
    expect(top.length).toBeGreaterThan(0);
    expectSame(await membersOf({ type: 'prediction', measure: 'clv', band: ['top'] }), top);
    expectSame(await membersOf({ type: 'prediction', measure: 'clv', atLeast: 5000 }), consented.filter((row) => row.spend_12m !== null && Number(row.spend_12m) >= 5000));
    expectSame(await membersOf({ type: 'prediction', measure: 'p_alive', atLeast: 50 }), consented.filter((row) => row.p_alive !== null && Number(row.p_alive) * 100 >= 50));
    expectSame(await membersOf({ type: 'prediction', measure: 'next_purchase', withinDays: 30 }), consented.filter((row) => row.next_purchase_status === 'upcoming' && row.in_days !== null && row.in_days <= 30));
    expectSame(await membersOf({ type: 'prediction', measure: 'next_purchase', overdue: true }), consented.filter((row) => row.next_purchase_status === 'overdue'));
    expectSame(await membersOf({ type: 'prediction', measure: 'discount', band: ['high'] }), consented.filter((row) => row.discount_band === 'high'));
    const product = consented.find((row) => row.affinity?.length)?.affinity?.[0]?.product;
    expect(product).toBeTruthy();
    expectSame(await membersOf({ type: 'prediction', measure: 'affinity', product: product!.toUpperCase() }), consented.filter((row) => row.affinity?.some((one) => one.product.toLowerCase() === product!.toLowerCase())));
    // The rule reads in words, in each language.
    expect(describeRules(rules({ type: 'prediction', measure: 'clv', band: ['top'] }) as RuleDocument, 'en')).toBe('lifetime value is top');
    expect(describeRules(rules({ type: 'prediction', measure: 'next_purchase', withinDays: 7 }) as RuleDocument, 'ar')).toContain('7');
    expect(describeRules(rules({ type: 'prediction', measure: 'best_channel', channel: ['sms'] }) as RuleDocument, 'hi')).toContain('एसएमएस');
  });

  it('refuses options that do not belong to the measure, and a range that cannot match', async () => {
    for (const bad of [
      { type: 'prediction', measure: 'clv', band: ['top'], atLeast: 10 },
      { type: 'prediction', measure: 'clv', band: ['high'] },
      { type: 'prediction', measure: 'clv', atLeast: 10, atMost: 5 },
      { type: 'prediction', measure: 'p_alive', atLeast: 120 },
      { type: 'prediction', measure: 'next_purchase' },
      { type: 'prediction', measure: 'discount', band: ['top'] },
      { type: 'prediction', measure: 'best_channel' },
      { type: 'prediction', measure: 'affinity', product: '   ' },
      { type: 'prediction', measure: 'weather' },
    ]) {
      await marketer.post('/v1/segments/preview').send({ rules: rules(bad) }).expect(400);
    }
  });

  it('only people with scores:view may preview or save one (as with score conditions)', async () => {
    const rule = rules({ type: 'prediction', measure: 'best_channel', channel: ['email', 'whatsapp'] });
    expect((await marketer.post('/v1/segments/preview').send({ rules: rule }).expect(200)).body.matched).toBeGreaterThanOrEqual(0);
    // Viewers cannot preview one (counts and masked names) or save one.
    expect((await viewer.post('/v1/segments/preview').send({ rules: rule }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    // Nested in a group counts the same.
    const nested = { version: 1, root: { op: 'and', rules: [{ op: 'or', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN'] }, { type: 'prediction', measure: 'clv', band: ['top'] }] }] } };
    expect((await viewer.post('/v1/segments/preview').send({ rules: nested }).expect(403)).body.error.code).toBe('segment_score_forbidden');
  });

  it('a segment on predictions follows the next run: withdrawn profiling consent drops the person', async () => {
    const before = await membersOf({ type: 'prediction', measure: 'clv', band: ['top', 'middle', 'low'] });
    const leaving = [...before][0]!;
    await owner.post(`/v1/contacts/${leaving}/consent`).send({ purpose: 'profiling', status: 'withdrawn', source: 'manual' }).expect(201);
    await app.get(PredictiveService).runCompany(LOTUS_ID);
    const after = new Set(await asAdmin(async (client) => (await client.query<{ contact_id: string }>(`SELECT contact_id FROM segments.memberships WHERE segment_id = $1 AND contact_id = ANY($2::uuid[])`, [segmentIds.at(-1), people.ids])).rows.map((row) => row.contact_id)));
    expect(after.has(leaving)).toBe(false);
    expect(after.size).toBe(before.size - 1);
    await owner.post(`/v1/contacts/${leaving}/consent`).send({ purpose: 'profiling', status: 'given', source: 'manual' }).expect(201);
  });

  it('journeys: a branch or goal condition on the same predictions, read when the person reaches it', async () => {
    const bad: string[] = [];
    expect(parseCondition({ kind: 'prediction', measure: 'clv_band', value: 'huge' }, (path) => bad.push(path))).toBeNull();
    expect(bad).toEqual(['.value']);
    const rows = await values();
    const top = rows.find((row) => row.clv_band === 'top' && !people.noConsent.includes(row.contact_id))!;
    const withoutConsent = people.noConsent[0]!;
    const condition = parseCondition({ kind: 'prediction', measure: 'clv_band', value: 'top' }, () => undefined)!;
    await inCompany(LOTUS_ID, async (client) => {
      expect(evaluate(condition, await loadFacts(client, top.contact_id, new Date(0), brand))).toBe(true);
      expect(evaluate(condition, await loadFacts(client, withoutConsent, new Date(0), brand))).toBe(false);
      const channel = parseCondition({ kind: 'prediction', measure: 'best_channel', value: top.best_channel ?? 'email' }, () => undefined)!;
      expect(evaluate(channel, await loadFacts(client, top.contact_id, new Date(0), brand))).toBe(top.best_channel !== null);
      const due = rows.find((row) => row.next_purchase_status === 'overdue' && !people.noConsent.includes(row.contact_id));
      if (due) expect(evaluate(parseCondition({ kind: 'prediction', measure: 'next_purchase', value: 'overdue' }, () => undefined)!, await loadFacts(client, due.contact_id, new Date(0), brand))).toBe(true);
    });
  });

  it('journeys: only people with scores:view may save a prediction condition; the editor is told (review issue 3)', async () => {
    const agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    // Agency and the AI agent role may edit journeys but not see scores.
    expect(roleHas('agency', 'journeys:edit') && !roleHas('agency', 'scores:view')).toBe(true);
    expect(roleHas('ai_agent', 'journeys:edit') && !roleHas('ai_agent', 'scores:view')).toBe(true);
    const branch = (condition: Record<string, unknown>) => ({
      trigger: { kind: 'manual' },
      entry: { reEntry: 'never' },
      goal: null,
      start: 'check',
      nodes: [
        { id: 'check', type: 'branch', position: { x: 40, y: 10 }, config: { condition } },
        { id: 'mark', type: 'tag', position: { x: 40, y: 190 }, config: { add: ['vip'] } },
      ],
      edges: [{ from: 'check', to: 'mark', branch: 'yes' }],
    });
    const prediction = { kind: 'prediction', measure: 'clv_band', value: 'top' };
    expect(predictionFields(parseDefinition(branch(prediction), false).definition)).toEqual(['definition.nodes.0.config.condition']);
    expect(predictionFields(parseDefinition({ ...branch({ kind: 'tag', tag: 'x', has: true }), goal: { condition: prediction } }, false).definition)).toEqual(['definition.goal.condition']);

    const refused = (await agency.post('/v1/journeys').set('Accept-Language', 'ar').send({ brandId: brand, name: `Agency prediction ${tag}`, definition: branch(prediction) }).expect(403)).body;
    expect(refused.error).toMatchObject({ code: 'journey_prediction_forbidden', fields: [{ field: 'definition.nodes.0.config.condition', code: 'journey_prediction_forbidden' }] });
    await agency.post('/v1/journeys').send({ brandId: brand, name: `Agency goal ${tag}`, definition: { ...branch({ kind: 'tag', tag: 'x', has: true }), goal: { condition: prediction } } }).expect(403);
    // Without a prediction it saves; adding one later is refused, and nothing changed.
    const plain = (await agency.post('/v1/journeys').send({ brandId: brand, name: `Agency plain ${tag}`, definition: branch({ kind: 'tag', tag: 'x', has: true }) }).expect(201)).body;
    await agency.put(`/v1/journeys/${plain.id}`).send({ definition: branch(prediction) }).expect(403);
    const stored = await asAdmin(async (client) => (await client.query<{ definition: { nodes: { config: { condition: { kind: string } } }[] } }>('SELECT definition FROM journeys.versions WHERE journey_id = $1', [plain.id])).rows[0]!.definition);
    expect(stored.nodes[0]!.config.condition.kind).toBe('tag');
    // People with scores:view may; the editor's options say who may.
    await marketer.post('/v1/journeys').send({ brandId: brand, name: `Marketer prediction ${tag}`, definition: branch(prediction) }).expect(201);
    expect((await agency.get('/v1/journeys/options').expect(200)).body.predictions).toBe(false);
    expect((await marketer.get('/v1/journeys/options').expect(200)).body.predictions).toBe(true);
  });

  it('the Accuracy tab: every model with its holdout figure next to its baseline, or why it refused', async () => {
    const items = (await marketer.get('/v1/predictions/accuracy').expect(200)).body.items as { model: string; outcome: string; value: number | null; baseline: number | null; baselineKind: string | null; data: { n: number } | null; refusal: { code: string } | null }[];
    const models = new Set(items.map((item) => item.model));
    for (const model of ['conversion', 'churn', 'clv', 'next_purchase', 'affinity', 'discount', 'best_channel', 'forecast', 'lookalike']) expect(models.has(model)).toBe(true);
    const overview = (await marketer.get('/v1/predictions').expect(200)).body;
    const clv = items.find((item) => item.model === 'clv')!;
    expect(clv).toMatchObject({ outcome: 'fitted', value: overview.models.clv.metrics.holdout.mae, baseline: overview.models.clv.metrics.holdout.baselineMae, baselineKind: 'past_rate' });
    // Each value model matches its own holdout figures, or its refusal.
    const holdoutOf: Record<string, (holdout: Record<string, number>) => [number, number]> = {
      next_purchase: (h) => [h.hitRate!, h.baselineHitRate!],
      affinity: (h) => [h.hitRate!, h.baselineHitRate!],
      best_channel: (h) => [h.rate!, h.baselineRate!],
    };
    for (const [kind, read] of Object.entries(holdoutOf)) {
      const model = overview.models[kind];
      const item = items.find((one) => one.model === kind)!;
      if (model.outcome === 'fitted') {
        const [value, baseline] = read(model.metrics.holdout);
        expect(item).toMatchObject({ outcome: 'fitted', value, baseline });
      } else expect(item).toMatchObject({ outcome: 'refused', value: null, refusal: { code: model.refusal.code } });
    }
    // A refused or not-run model never carries a figure.
    for (const item of items) if (item.outcome !== 'fitted') expect(item).toMatchObject({ value: null, baseline: null });
    // Another company with too little history: nothing measured, every model says why or that it has not run.
    const other = (await desert.get('/v1/predictions/accuracy').expect(200)).body.items as typeof items;
    expect(other.every((item) => item.value === null)).toBe(true);
    expect(other.find((item) => item.model === 'forecast')).toMatchObject({ outcome: 'refused', refusal: { code: expect.stringMatching(/^too_(little_revenue_history|few_months_to_check)$/) } });
    // Viewers do not hold scores:view.
    await viewer.get('/v1/predictions/accuracy').expect(403);
  });
});
