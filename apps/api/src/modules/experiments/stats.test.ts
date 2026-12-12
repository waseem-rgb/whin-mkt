// M27-03: the statistics on known values — the normal quantile, chi-square for any degrees of
// freedom, lift with its interval, the always-valid sequential p-value (it never goes back up), the
// Bayesian probability to be best (seeded: the same every time), the sample-size calculator (with the
// Bonferroni correction for more variants), the sample-ratio check, and the assessment: no winner
// before a fixed test's end, guardrails before any automatic winner, and a recommended action.
import { describe, expect, it } from 'vitest';
import { chiSquareP, sampleSizePerVariant } from '../campaigns/ab-stats.js';
import { assess, bayesOf, chiSquareSurvival, DRAWS, drawBayes, liftOf, msprtP, normalQuantile, sampleSize, srmP } from './stats-rules.js';

describe('M27-03 statistics', () => {
  it('the normal quantile and chi-square agree with the tables and with the M04 closed forms', () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959963985, 6);
    expect(normalQuantile(0.8)).toBeCloseTo(0.841621234, 6);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232306, 6);
    for (const [x, df] of [[3.841459, 1], [5.991465, 2], [7.814728, 3]] as const) expect(chiSquareSurvival(x, df)).toBeCloseTo(chiSquareP(x, df), 7);
    // df 7 and 8 (multivariate with 8 or 9 cells): the 5 % points.
    expect(chiSquareSurvival(14.06714, 7)).toBeCloseTo(0.05, 5);
    expect(chiSquareSurvival(15.50731, 8)).toBeCloseTo(0.05, 5);
  });

  it('lift: the difference with a 95 % interval and the relative lift', () => {
    const lift = liftOf({ label: 'A', n: 1000, x: 200 }, { label: 'B', n: 1000, x: 250 })!;
    expect(lift.diff).toBeCloseTo(0.05, 10);
    expect(lift.low).toBeCloseTo(0.05 - 1.959964 * Math.sqrt(0.2 * 0.8 / 1000 + 0.25 * 0.75 / 1000), 5);
    expect(lift.relative).toBeCloseTo(0.25, 10);
    expect(lift.relLow!).toBeGreaterThan(0);
    expect(liftOf({ label: 'A', n: 0, x: 0 }, { label: 'B', n: 10, x: 1 })).toBeNull();
    // Fix round 1: more successes than trials never gives NaN (counted as every trial a success).
    const over = liftOf({ label: 'A', n: 10, x: 2 }, { label: 'B', n: 3, x: 5 })!;
    expect([over.diff, over.low, over.high, over.relative].every((value) => Number.isFinite(value))).toBe(true);
    expect(over.diff).toBeCloseTo(0.8, 10);
  });

  it('the sequential p-value is large on small samples, small on a clear difference, and its running minimum is kept', () => {
    expect(msprtP({ label: 'A', n: 100, x: 10 }, { label: 'B', n: 100, x: 14 })).toBeGreaterThan(0.5);
    expect(msprtP({ label: 'A', n: 5000, x: 500 }, { label: 'B', n: 5000, x: 650 })).toBeLessThan(0.001);
    // The same data looked at with a fixed test would be "significant" sooner: the always-valid one is stricter.
    const fixed = assess({ method: 'fixed', arms: [{ label: 'A', n: 1000, x: 100 }, { label: 'B', n: 1000, x: 130 }], ended: true, seed: 's' });
    const sequential = assess({ method: 'sequential', arms: [{ label: 'A', n: 1000, x: 100 }, { label: 'B', n: 1000, x: 130 }], ended: false, seed: 's' });
    expect(fixed.winner).toBe('B');
    expect(sequential.winner).toBeNull();
    expect(sequential.p!).toBeGreaterThan(fixed.p!);
    // A later look with worse data keeps the earlier, smaller p-value.
    const later = assess({ method: 'sequential', arms: [{ label: 'A', n: 1100, x: 110 }, { label: 'B', n: 1100, x: 112 }], ended: false, previousSeqP: 0.02, seed: 's' });
    expect(later.seqP).toBe(0.02);
  });

  it('Bayesian: the probability to be best and the expected loss, the same every time for the same data', () => {
    const arms = [{ label: 'A', n: 2000, x: 200 }, { label: 'B', n: 2000, x: 260 }];
    const one = bayesOf(arms, 'test-1');
    expect(one).toEqual(bayesOf(arms, 'test-1'));
    // Fix round 1: a kept answer is the same as drawing again, and changing a returned answer changes nothing kept.
    expect(one).toEqual(drawBayes(arms, 'test-1', DRAWS));
    const changed = bayesOf(arms, 'test-1');
    changed.probBest.A = 42;
    expect(bayesOf(arms, 'test-1')).toEqual(drawBayes(arms, 'test-1', DRAWS));
    expect(one.probBest.B!).toBeGreaterThan(0.99);
    expect(one.probBest.A! + one.probBest.B!).toBeCloseTo(1, 10);
    expect(one.expectedLoss.B!).toBeLessThan(0.0005);
    expect(one.liftLow.B!).toBeGreaterThan(0);
    const won = assess({ method: 'bayesian', arms, ended: false, seed: 'test-1' });
    expect(won).toMatchObject({ winner: 'B', recommendation: { code: 'send_winner' } });
    expect(won.confidence!).toBeGreaterThan(0.99);
    const close = assess({ method: 'bayesian', arms: [{ label: 'A', n: 300, x: 30 }, { label: 'B', n: 300, x: 33 }], ended: false, seed: 'x' });
    expect(close.winner).toBeNull();
    expect(close.recommendation.code).toBe('keep_running');
  });

  it('the sample-size calculator matches the M04 formula for two variants and corrects for more', () => {
    const two = sampleSize({ baselinePct: 10, minLiftPct: 20, variants: 2, confidencePct: 95, powerPct: 80, dailyPeople: 1000 })!;
    expect(two.perVariant).toBe(sampleSizePerVariant(0.1, 0.12));
    expect(two).toMatchObject({ total: two.perVariant * 2, days: Math.ceil((two.perVariant * 2) / 1000) });
    const four = sampleSize({ baselinePct: 10, minLiftPct: 20, variants: 4, confidencePct: 95, powerPct: 80, dailyPeople: null })!;
    expect(four.perVariant).toBeGreaterThan(two.perVariant);
    expect(four.alphaPerComparison).toBeCloseTo(0.05 / 3, 10);
    expect(four.days).toBeNull();
    expect(sampleSize({ baselinePct: 0, minLiftPct: 20, variants: 2, confidencePct: 95, powerPct: 80, dailyPeople: null })).toBeNull();
    expect(sampleSize({ baselinePct: 90, minLiftPct: 20, variants: 2, confidencePct: 95, powerPct: 80, dailyPeople: null })).toBeNull();
  });

  it('guardrails: too few people, a broken split and more unsubscribes stop an automatic winner', () => {
    expect(srmP([500, 500], [50, 50])).toBeCloseTo(1, 10);
    expect(srmP([600, 400], [50, 50])).toBeLessThan(0.001);
    const small = assess({ method: 'fixed', arms: [{ label: 'A', n: 60, x: 5 }, { label: 'B', n: 60, x: 30 }], ended: true, seed: 's' });
    expect(small.winner).toBeNull();
    expect(small.guardrails.find((g) => g.code === 'enough_people')).toMatchObject({ passed: false, params: { have: 60, need: 100 } });
    const broken = assess({ method: 'fixed', arms: [{ label: 'A', n: 1200, x: 100 }, { label: 'B', n: 800, x: 130 }], shares: [50, 50], ended: true, seed: 's' });
    expect(broken).toMatchObject({ winner: null, recommendation: { code: 'check_setup' } });
    const hurts = assess({ method: 'fixed', arms: [{ label: 'A', n: 2000, x: 200, unsubscribes: 4 }, { label: 'B', n: 2000, x: 280, unsubscribes: 30 }], ended: true, seed: 's' });
    expect(hurts).toMatchObject({ winner: null, recommendation: { code: 'guardrail_hurt' } });
    const planned = assess({ method: 'fixed', arms: [{ label: 'A', n: 1000, x: 100 }, { label: 'B', n: 1000, x: 140 }], plannedPerArm: 1500, ended: true, seed: 's' });
    expect(planned.winner).toBeNull();
    expect(planned.guardrails[0]).toMatchObject({ code: 'enough_plan', passed: false, params: { have: 1000, need: 1500 } });
  });

  it('a fixed test is not judged before its end; level results say there is no real difference', () => {
    const early = assess({ method: 'fixed', arms: [{ label: 'A', n: 1000, x: 100 }, { label: 'B', n: 1000, x: 140 }], ended: false, seed: 's' });
    expect(early).toMatchObject({ winner: null, leader: 'B', recommendation: { code: 'wait_for_end' } });
    expect(early.lift).toMatchObject({ arm: 'B', against: 'A' });
    const level = assess({ method: 'fixed', arms: [{ label: 'A', n: 100_000, x: 10_000 }, { label: 'B', n: 100_000, x: 10_010 }], ended: true, seed: 's' });
    expect(level.recommendation.code).toBe('stop_no_difference');
    const more = assess({ method: 'fixed', arms: [{ label: 'A', n: 500, x: 50 }, { label: 'B', n: 500, x: 60 }], ended: true, seed: 's' });
    expect(more.recommendation.code).toBe('keep_running');
    expect(more.recommendation.params.more).toBeGreaterThan(0);
    expect(assess({ method: 'fixed', arms: [{ label: 'A', n: 0, x: 0 }, { label: 'B', n: 0, x: 0 }], ended: true, seed: 's' }).recommendation.code).toBe('no_data');
  });
});
