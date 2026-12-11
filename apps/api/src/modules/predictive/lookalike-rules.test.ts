// M24-03: lookalikes rank the people like the seed first, say which signals made them alike, and
// find the held-out quarter of the seed far more often than chance.
import { describe, expect, it } from 'vitest';
import { FEATURES, type FeatureValues } from '../autopilot/predict-rules.js';
import { lookalike, MAX_SIZE } from './lookalike-rules.js';
import { random } from './simulate.js';

const blank = (): FeatureValues => Object.fromEntries(FEATURES.map((feature) => [feature, 0])) as FeatureValues;

/** Engaged buyers: many opens, clicks and purchases, seen recently. Others: little of each. */
function person(rand: () => number, engaged: boolean): FeatureValues {
  const values = blank();
  values.emailOpens90 = Math.round((engaged ? 12 : 1) * (0.5 + rand()));
  values.clicks90 = Math.round((engaged ? 5 : 0.3) * (0.5 + rand()));
  values.purchases365 = Math.round((engaged ? 6 : 0.4) * (0.5 + rand()));
  values.recencyDays = Math.round((engaged ? 5 : 150) * (0.5 + rand()));
  values.daysSincePurchase = Math.round((engaged ? 20 : 500) * (0.5 + rand()));
  values.visits30 = Math.round(rand() * 3);
  return values;
}

describe('Lookalike audiences (M24-03)', () => {
  const rand = random(11);
  const seed = Array.from({ length: 80 }, (_, i) => ({ id: `s${String(i).padStart(3, '0')}`, values: person(rand, true) }));
  // 100 people like the seed among 900 who are not.
  const candidates = Array.from({ length: 1000 }, (_, i) => ({ id: `c${String(i).padStart(4, '0')}`, values: person(rand, i % 10 === 0) }));

  it('ranks people like the seed first, with the signals that made them alike', () => {
    const { audience, metrics } = lookalike(seed, candidates, 100);
    expect(audience).toHaveLength(100);
    const alike = audience.filter((row) => Number(row.id.slice(1)) % 10 === 0).length;
    expect(alike).toBeGreaterThanOrEqual(85);
    expect(audience[0]!.similarity).toBeGreaterThanOrEqual(audience[99]!.similarity);
    expect(audience.every((row) => row.similarity > 0 && row.similarity <= 1)).toBe(true);
    expect(audience[0]!.reasons.length).toBeGreaterThan(0);
    expect(metrics.signals.map((signal) => signal.feature)).toEqual(expect.arrayContaining(['emailOpens90']));
    expect(metrics.signals.find((signal) => signal.feature === 'emailOpens90')?.direction).toBe('up');
    for (const signal of metrics.signals) expect(signal.direction).toBe(['recencyDays', 'daysSincePurchase'].includes(signal.feature) ? 'down' : 'up');
    expect(new Set(audience.map((row) => row.id)).size).toBe(100);
    expect(audience.some((row) => row.id.startsWith('s'))).toBe(false);
  });

  it('the held-out quarter of the seed is found far more often than chance', () => {
    const { metrics } = lookalike(seed, candidates, 100);
    expect(metrics.heldOut).toBeGreaterThan(10);
    expect(metrics.heldOut).toBeLessThan(35);
    expect(metrics.chance).toBeCloseTo(100 / (1000 + metrics.heldOut), 2);
    expect(metrics.recall).toBeGreaterThan(0.6);
    expect(metrics.lift).toBeGreaterThan(4);
    expect(metrics).toMatchObject({ seed: 80, candidates: 1000, size: 100 });
  });

  it('a seed like everyone else gives no lift; sizes are capped', () => {
    const plain = Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, values: person(rand, i % 10 === 0) }));
    const { metrics } = lookalike(plain, candidates, 100);
    expect(metrics.lift ?? 0).toBeLessThan(3);
    expect(lookalike(seed, candidates, 5000).audience).toHaveLength(1000);
    expect(lookalike(seed, candidates.slice(0, 10), MAX_SIZE + 10).metrics.size).toBe(10);
  });

  it('is the same every time for the same people', () => {
    const one = lookalike(seed, candidates, 50);
    const two = lookalike([...seed].reverse(), [...candidates].reverse(), 50);
    expect(two.audience.map((row) => row.id)).toEqual(one.audience.map((row) => row.id));
    expect(two.metrics).toEqual(one.metrics);
  });
});
