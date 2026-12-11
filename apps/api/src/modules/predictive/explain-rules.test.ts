// M24-06: exact Shapley values add up to the gap from the reference; the scores' shares match the
// linear model's direction; lifetime value and next purchase are explained against the typical customer.
import { describe, expect, it } from 'vitest';
import { FEATURES, type FeatureValues, starterModel } from '../autopilot/predict-rules.js';
import type { ClvParams } from './clv-rules.js';
import { explainClv, explainNext, explainScore, nextInputsOf, shapley, typicalNext } from './explain-rules.js';
import { money, signedMoney } from './numeric.js';

const blank = (): FeatureValues => Object.fromEntries(FEATURES.map((feature) => [feature, 0])) as FeatureValues;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe('Explanations (M24-06)', () => {
  it('signed money keeps the minus sign (money stays at least zero)', () => {
    expect(signedMoney(-1928.604)).toBe('-1928.60');
    expect(signedMoney(97.591)).toBe('97.59');
    expect(signedMoney(-0.001)).toBe('0.00');
    expect(money(-5)).toBe('0.00');
  });

  it('Shapley values: additive functions give each input its own part; interactions are split fairly; they add up', () => {
    expect(shapley(3, (mask) => (mask & 1 ? 5 : 0) + (mask & 2 ? -2 : 0) + (mask & 4 ? 1 : 0))).toEqual([5, -2, 1]);
    // f = 1 only when both are on: each gets half.
    expect(shapley(2, (mask) => (mask === 3 ? 1 : 0))).toEqual([0.5, 0.5]);
    const f = (mask: number) => Math.exp((mask & 1) * 0.7 + ((mask >> 1) & 1) * -0.3 + ((mask >> 2) & 1) * 1.1) * (1 + ((mask >> 3) & 1));
    expect(sum(shapley(4, f))).toBeCloseTo(f(15) - f(0), 10);
    expect(() => shapley(13, () => 0)).toThrow();
  });

  it('a churn score: shares in points add up to score minus the average person, signs follow the weights', () => {
    const params = starterModel('churn');
    const values = { ...blank(), recencyDays: 200, daysSincePurchase: 400, purchases365: 0, emailOpens90: 0 };
    const why = explainScore(params, values);
    expect(why.result).toBeGreaterThan(why.reference);
    expect(sum(why.shares.map((one) => one.amount))).toBeCloseTo(why.result - why.reference, 1);
    expect(why.shares[0]!.input).toBe('daysSincePurchase');
    expect(why.shares.find((one) => one.input === 'daysSincePurchase')!.amount).toBeGreaterThan(0);
    expect(why.shares.find((one) => one.input === 'recencyDays')!.amount).toBeGreaterThan(0);
    // Someone exactly at the average has nothing to explain (here: means of zero, nothing done).
    const atMeans = { ...params, means: Object.fromEntries(params.features.map((feature) => [feature, 0])) };
    expect(explainScore(atMeans, blank())).toMatchObject({ shares: [], result: explainScore(atMeans, blank()).reference });
  });

  it('lifetime value against the typical customer: more purchases and a bigger order raise it, a long silence lowers it', () => {
    const params: ClvParams = { bgnbd: { r: 0.6, alpha: 4, a: 0.8, b: 2.5 }, gg: { p: 6, q: 4, v: 15 }, endDay: 0 };
    const typical = { x: 2, tx: 30, T: 52, m: 40 };
    const loyal = explainClv(params, { x: 10, tx: 50, T: 52, m: 80 }, typical);
    expect(sum(loyal.shares.map((one) => one.amount))).toBeCloseTo(loyal.result - loyal.reference, 1);
    expect(loyal.shares.find((one) => one.input === 'purchases')!.amount).toBeGreaterThan(0);
    expect(loyal.shares.find((one) => one.input === 'averageOrder')!.amount).toBeGreaterThan(0);
    const silent = explainClv(params, { x: 10, tx: 5, T: 52, m: 40 }, typical);
    expect(silent.shares.find((one) => one.input === 'weeksSinceLast')!.amount).toBeLessThan(0);
    expect(silent.shares.find((one) => one.input === 'weeksSinceLast')).toMatchObject({ value: 47, reference: 22 });
    // A one-time buyer (no average order of repeats yet).
    const once = explainClv(params, { x: 0, tx: 0, T: 10, m: null }, typical);
    expect(sum(once.shares.map((one) => one.amount))).toBeCloseTo(once.result - once.reference, 1);
    expect(once.shares.find((one) => one.input === 'averageOrder')!.value).toBeNull();
  });

  it('next purchase against the typical repeat buyer, in days', () => {
    const history = { id: 'a', purchases: [100, 110, 120, 130].map((day) => ({ day, amount: 1 })) };
    expect(nextInputsOf(history, 140)).toEqual({ usualGap: 10, gapsSeen: 3, daysSinceLast: 10 });
    expect(nextInputsOf({ id: 'b', purchases: [{ day: 1, amount: 1 }] }, 140)).toBeNull();
    const typical = typicalNext([history, { id: 'c', purchases: [0, 40, 80].map((day) => ({ day, amount: 1 })) }, { id: 'd', purchases: [10, 60].map((day) => ({ day, amount: 1 })) }], 140)!;
    expect(typical).toEqual({ usualGap: 40, gapsSeen: 2, daysSinceLast: 60 });
    const why = explainNext({ typicalGapDays: 30 }, nextInputsOf(history, 140)!, typical);
    // Own gap 10 over 3 gaps: (30 + 2·30) / 5 = 18 − 10 days since = 8 days to go.
    expect(why.result).toBe(8);
    expect(sum(why.shares.map((one) => one.amount))).toBeCloseTo(why.result - why.reference, 0);
    expect(why.shares.find((one) => one.input === 'daysSinceLast')!.amount).toBeGreaterThan(0);
    expect(why.shares.find((one) => one.input === 'usualGap')!.amount).toBeLessThan(0);
  });
});
