// M28-02 / M28-08: the mix model on practice data with known truth, carry-over, saturation, thin
// data, determinism, the simulator and the best split (no database).
import { describe, expect, it } from 'vitest';
import { adstock, bestSplit, compare, fitMmm, missingFor, practiceSeries, saturate, simulate, steadyResponse } from './mmm-rules.js';

describe('M28-02 marketing mix model', () => {
  const { series, truth } = practiceSeries('2026-12-07');
  const result = fitMmm(series);

  it('carries spend over (geometric adstock) and saturates (Hill)', () => {
    expect(adstock([100, 0, 0], 0.5)).toEqual([100, 50, 25]);
    expect(saturate(50, 50)).toBe(0.5);
    expect(saturate(0, 50)).toBe(0);
    expect(steadyResponse(50, 0.5, 100)).toBeCloseTo(0.5, 10);
  });

  it('recovers the known ROI of every practice channel inside (or within 10% of) its 90% interval', () => {
    expect(result.weeks).toBe(104);
    for (const channel of result.channels) {
      const known = truth[channel.key]!;
      const roi = channel.roi!;
      expect(roi.low).toBeLessThanOrEqual(roi.mean);
      expect(roi.high).toBeGreaterThanOrEqual(roi.mean);
      expect(known.roi).toBeGreaterThan(roi.low * 0.9);
      expect(known.roi).toBeLessThan(roi.high * 1.1);
      expect(channel.decay).toBe(known.decay);
    }
    expect(result.fit.r2).toBeGreaterThan(0.8);
    expect(result.fit.holdoutMape).not.toBeNull();
    expect(result.fit.holdoutMape!).toBeLessThan(0.1);
    // Baseline + channels make the revenue (contribution means add up to it).
    const sum = result.baseline.mean + result.channels.reduce((total, channel) => total + channel.contribution.mean, 0);
    expect(sum / result.revenue).toBeCloseTo(1, 6);
  });

  it('gives the same answer for the same data and seed', () => {
    expect(fitMmm(series)).toEqual(result);
  });

  it('says what is missing with too few weeks or no spend that changes', () => {
    const short = { weeks: series.weeks.slice(0, 10), channels: [{ key: 'email', spend: Array(10).fill(100) }], revenue: series.revenue.slice(0, 10) };
    expect(missingFor(short)).toEqual([
      { what: 'weeks', have: 10, need: 26 },
      { what: 'varying_channel', have: 0, need: 1 },
    ]);
    expect(missingFor(series)).toEqual([]);
  });

  it('M28-08: the simulator predicts more revenue for more budget, with diminishing returns, and the best split beats an even split', () => {
    const even = Object.fromEntries(result.channels.map((channel) => [channel.key, 40_000]));
    const double = Object.fromEntries(result.channels.map((channel) => [channel.key, 80_000]));
    const a = simulate(result, even);
    const b = simulate(result, double);
    expect(b.total.mean).toBeGreaterThan(a.total.mean);
    expect(b.total.mean).toBeLessThan(2 * a.total.mean);
    expect(a.total.low).toBeLessThanOrEqual(a.total.mean);
    const best = bestSplit(result, 120_000);
    expect(Object.values(best).reduce((x, y) => x + y, 0)).toBeCloseTo(120_000, 0);
    expect(simulate(result, best).total.mean).toBeGreaterThanOrEqual(a.total.mean);
    // No channel is pushed past 1.5 × the most it ever spent in a week.
    for (const channel of result.channels) expect(best[channel.key]!).toBeLessThanOrEqual(channel.weeklyMax * 1.5 + 1);
    // Against the even split: the change and the return per 1 spent, with 90% intervals.
    const versus = compare(result, best, even);
    expect(versus.change.mean).toBeCloseTo(simulate(result, best).total.mean - a.total.mean, 6);
    expect(versus.change.low).toBeLessThanOrEqual(versus.change.mean);
    expect(versus.change.high).toBeGreaterThanOrEqual(versus.change.mean);
    expect(versus.roi!.mean).toBeCloseTo(simulate(result, best).total.mean / 120_000, 6);
    expect(versus.roi!.low).toBeLessThanOrEqual(versus.roi!.mean);
    expect(compare(result, even, even).change).toEqual({ mean: 0, low: 0, high: 0 });
    expect(compare(result, {}, even).roi).toBeNull();
  });
});
