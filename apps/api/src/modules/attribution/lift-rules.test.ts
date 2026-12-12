// M28-03: holdout groups, audience lift and geo lift on known numbers (no database).
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { armOf, audienceLift, geoLift } from './lift-rules.js';

describe('M28-03 incrementality', () => {
  it('puts the same person in the same group every time, and about the holdout share in the holdout', () => {
    const test = randomUUID();
    const people = Array.from({ length: 4000 }, () => randomUUID());
    const arms = people.map((person) => armOf(test, person, 10));
    expect(people.map((person) => armOf(test, person, 10))).toEqual(arms);
    const share = arms.filter((arm) => arm === 'holdout').length / people.length;
    expect(share).toBeGreaterThan(0.08);
    expect(share).toBeLessThan(0.12);
  });

  it('audience lift: 12% against 8% on 1,000 people each is proven, with the interval around 4 points', () => {
    const result = audienceLift({ people: 1000, converters: 120, revenue: 240_000 }, { people: 1000, converters: 80, revenue: 150_000 });
    expect(result.verdict).toBe('proven');
    expect(result.difference!.estimate).toBeCloseTo(0.04, 10);
    // se = sqrt(.12·.88/1000 + .08·.92/1000) = 0.013387; ±1.96 se.
    expect(result.difference!.low).toBeCloseTo(0.04 - 1.959964 * 0.013387, 4);
    expect(result.relative!.estimate).toBeCloseTo(0.5, 10);
    expect(result.extraConverters!.estimate).toBeCloseTo(40, 6);
    expect(result.treatment.revenuePerPerson).toBe(240);
  });

  it('audience lift: a small difference is not proven; small groups are not enough data', () => {
    expect(audienceLift({ people: 500, converters: 52, revenue: 0 }, { people: 500, converters: 48, revenue: 0 }).verdict).toBe('not_proven');
    const thin = audienceLift({ people: 90, converters: 3, revenue: 0 }, { people: 10, converters: 1, revenue: 0 });
    expect(thin.verdict).toBe('not_enough_data');
    expect(thin.missing).toEqual([
      { what: 'treatment', have: 90, need: 100 },
      { what: 'holdout', have: 10, need: 100 },
      { what: 'converters', have: 4, need: 10 },
    ]);
  });

  it('geo lift: test cities sell 1.5× the control cities before; with 30% more during the test the lift is proven', () => {
    const pre = Array.from({ length: 28 }, (_, i) => ({ test: 15 + (i % 3), control: 10 + (i % 2) }));
    const during = Array.from({ length: 14 }, (_, i) => ({ test: Math.round((15 + (i % 3)) * 1.3), control: 10 + (i % 2) }));
    const result = geoLift({ pre, during });
    expect(result.verdict).toBe('proven');
    const ratio = result.testPre / result.controlPre;
    expect(result.counterfactual).toBeCloseTo(ratio * result.controlDuring, 6);
    expect(result.lift!.estimate).toBeCloseTo(result.actual - result.counterfactual!, 6);
    expect(result.lift!.low).toBeGreaterThan(0);
    expect(result.relative!.estimate).toBeGreaterThan(0.2);
    // The same days and seed give the same interval.
    expect(geoLift({ pre, during })).toEqual(result);
  });

  it('geo lift: no change is not proven; too few days is not enough data', () => {
    const pre = Array.from({ length: 28 }, (_, i) => ({ test: 15 + (i % 5), control: 10 + (i % 4) }));
    const during = Array.from({ length: 14 }, (_, i) => ({ test: 15 + ((i + 2) % 5), control: 10 + (i % 4) }));
    expect(geoLift({ pre, during }).verdict).toBe('not_proven');
    const thin = geoLift({ pre: pre.slice(0, 5), during: during.slice(0, 3) });
    expect(thin.verdict).toBe('not_enough_data');
    expect(thin.missing.map((item) => item.what)).toEqual(['pre_days', 'test_days']);
  });
});
