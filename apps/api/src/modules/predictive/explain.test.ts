// M24-06 through the API: "Why?" for a person — the churn score against the average person, lifetime
// value and next purchase against the typical customer, each adding up; nothing without profiling
// consent or for a refused model; who may and another company.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ScoresService } from '../autopilot/scores.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const sum = (values: (string | number)[]) => values.reduce<number>((total, value) => total + Number(value), 0);

describe('Explanations (M24-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let people: PredictPeople;
  const tag = unique();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brand = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, brand, tag, { count: 220, seed: 61, currency: 'INR', withoutConsent: 5 });
    await owner.post('/v1/predictions/recompute').expect(200);
    await app.get(ScoresService).retrain(LOTUS_ID, 'churn', 'manual', null);
  });

  afterAll(async () => {
    await app.close();
  });

  it('explains lifetime value, next purchase and the churn score; the shares add up to the difference', async () => {
    // A repeat buyer with all three.
    const id = await asAdmin(async (client) =>
      (await client.query<{ contact_id: string }>(`SELECT contact_id FROM predict.customer_values WHERE contact_id = ANY($1::uuid[]) AND spend_12m IS NOT NULL AND next_purchase_on IS NOT NULL ORDER BY spend_12m DESC LIMIT 1`, [people.ids])).rows[0]!.contact_id,
    );
    const why = (await owner.get(`/v1/predictions/contacts/${id}/why`).expect(200)).body;
    expect(why.profilingConsent).toBe(true);
    const values = (await owner.get(`/v1/predictions/contacts/${id}`).expect(200)).body;

    expect(why.clv.currency).toBe('INR');
    expect(why.clv.shares.map((share: { input: string }) => share.input).sort()).toEqual(['averageOrder', 'purchases', 'weeksAsCustomer', 'weeksSinceLast']);
    expect(sum(why.clv.shares.map((share: { amount: string }) => share.amount))).toBeCloseTo(Number(why.clv.result) - Number(why.clv.reference), 0);
    // The explained value is the person's value (inputs are kept to 2 decimals).
    expect(Math.abs(Number(why.clv.result) - Number(values.clv.spend12m))).toBeLessThan(Math.max(1, Number(values.clv.spend12m) * 0.01));
    expect(why.clv.shares.find((share: { input: string }) => share.input === 'purchases')).toMatchObject({ value: values.clv.inputs.x, reference: expect.any(Number) });

    expect(why.nextPurchase.shares).toHaveLength(3);
    expect(sum(why.nextPurchase.shares.map((share: { amount: number }) => share.amount))).toBeCloseTo(why.nextPurchase.result - why.nextPurchase.reference, 0);

    expect(why.churn).toMatchObject({ method: expect.stringMatching(/trained|starter/) });
    expect(sum(why.churn.shares.map((share: { amount: number }) => share.amount))).toBeCloseTo(why.churn.result - why.churn.reference, 0);
    expect(why.churn.shares.length).toBeGreaterThan(0);
    // Not a lead: no conversion score to explain.
    expect(why.conversion).toBeNull();
  });

  it('a lapsed low-value customer: shares below the typical customer keep their minus sign and still add up (review issue 1)', async () => {
    const id = await asAdmin(async (client) =>
      (await client.query<{ contact_id: string }>(`SELECT contact_id FROM predict.customer_values WHERE contact_id = ANY($1::uuid[]) AND spend_12m IS NOT NULL ORDER BY spend_12m, p_alive LIMIT 1`, [people.ids])).rows[0]!.contact_id,
    );
    const why = (await owner.get(`/v1/predictions/contacts/${id}/why`).expect(200)).body;
    const amounts: string[] = why.clv.shares.map((share: { amount: string }) => share.amount);
    expect(Number(why.clv.result)).toBeLessThan(Number(why.clv.reference));
    expect(amounts.some((amount) => /^-\d+\.\d{2}$/.test(amount))).toBe(true);
    for (const amount of amounts) expect(amount).toMatch(/^-?\d+\.\d{2}$/);
    expect(sum(amounts)).toBeCloseTo(Number(why.clv.result) - Number(why.clv.reference), 0);
  });

  it('nothing without profiling consent;nothing for a refused model; who may and another company', async () => {
    const noConsent = (await owner.get(`/v1/predictions/contacts/${people.noConsent[0]}/why`).expect(200)).body;
    expect(noConsent).toEqual({ profilingConsent: false, conversion: null, churn: null, clv: null, nextPurchase: null });
    await viewer.get(`/v1/predictions/contacts/${people.ids[0]}/why`).expect(403);
    await desert.get(`/v1/predictions/contacts/${people.ids[0]}/why`).expect(404);
    await owner.get('/v1/predictions/contacts/nope/why').expect(404);
    // Desert's lifetime value refused: none of its people get a value explanation.
    await desert.post('/v1/predictions/recompute').expect(200);
    const desertPerson = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT c.id FROM contacts.contacts c JOIN tenant.companies t ON t.id = c.tenant_id WHERE t.display_name ILIKE 'Desert%' LIMIT 1`)).rows[0]!.id);
    const theirs = (await desert.get(`/v1/predictions/contacts/${desertPerson}/why`).expect(200)).body;
    expect(theirs.clv).toBeNull();
  });
});
