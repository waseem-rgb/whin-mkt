// M24-04: Holt / Holt-Winters on monthly revenue (method by months available, refusal below 6),
// the 80% range, the 3-month holdout against the naive guess, and the campaign rate.
import { describe, expect, it } from 'vitest';
import { campaignRate, fitSeries, forecastAt, forecastSum, holdoutOf } from './forecast-rules.js';
import { random } from './simulate.js';

/** 100k a month growing 2k a month, a December peak of +40k and a June dip of -20k, with noise. */
function seasonal(months: number, seed = 3): number[] {
  const rand = random(seed);
  return Array.from({ length: months }, (_, t) => 100_000 + 2_000 * t + (t % 12 === 11 ? 40_000 : t % 12 === 5 ? -20_000 : 0) + (rand() - 0.5) * 6_000);
}

describe('Revenue forecast (M24-04)', () => {
  it('chooses the method by the months available and refuses below 6', () => {
    expect(fitSeries([1, 2, 3, 4, 5])).toBeNull();
    expect(fitSeries(seasonal(6))?.method).toBe('holt');
    expect(fitSeries(seasonal(23))?.method).toBe('holt');
    expect(fitSeries(seasonal(24))?.method).toBe('holt_winters');
  });

  it('Holt-Winters follows the trend and the season; the range widens with the horizon', () => {
    const series = seasonal(36);
    const fit = fitSeries(series)!;
    // Month 36 is a January (t % 12 === 0): ≈ 172k; month 47 is a December: ≈ 234k.
    const january = forecastAt(fit, 1);
    const december = forecastAt(fit, 12);
    expect(january.value).toBeGreaterThan(160_000);
    expect(january.value).toBeLessThan(185_000);
    expect(december.value - forecastAt(fit, 11).value).toBeGreaterThan(25_000);
    expect(january.low).toBeLessThan(january.value);
    expect(december.high - december.low).toBeGreaterThan(january.high - january.low);
    const quarter = forecastSum(fit, [1, 2, 3]);
    expect(quarter.value).toBeCloseTo(forecastAt(fit, 1).value + forecastAt(fit, 2).value + forecastAt(fit, 3).value, 0);
    expect(forecastSum(fit, [1, 2, 3], 0.5).value).toBeCloseTo(quarter.value - january.value / 2, 0);
  });

  it('the holdout forecasts the last 3 months and beats the naive guess on seasonal data; needs 9 months', () => {
    const holdout = holdoutOf(seasonal(36))!;
    expect(holdout.rows).toHaveLength(3);
    expect(holdout.mape).toBeLessThan(8);
    expect(holdout.mape!).toBeLessThan(holdout.naiveMape!);
    expect(holdoutOf(seasonal(8))).toBeNull();
    expect(holdoutOf(seasonal(9))?.rows).toHaveLength(3);
    expect(holdoutOf([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])?.mape).toBeNull();
  });

  it('a flat series stays flat and never goes below zero', () => {
    const fit = fitSeries([50, 50, 50, 50, 50, 50, 50, 50])!;
    expect(forecastAt(fit, 3).value).toBeCloseTo(50, 5);
    const falling = fitSeries([600, 500, 400, 300, 200, 100])!;
    expect(forecastAt(falling, 6).value).toBe(0);
    expect(forecastAt(falling, 6).low).toBe(0);
  });

  it('campaign rate: revenue per recipient of past sends with a range and a check; fewer than 3 refuses', () => {
    expect(campaignRate([{ at: 1, recipients: 100, revenue: 500 }, { at: 2, recipients: 0, revenue: 0 }, { at: 3, recipients: 50, revenue: 100 }])).toEqual({ outcome: 'refused', refusal: { code: 'too_few_past_sends', have: 2, need: 3 } });
    const sends = [100, 200, 150, 300, 250].map((recipients, index) => ({ at: index, recipients, revenue: recipients * (4 + index * 0.5) }));
    const rate = campaignRate(sends);
    expect(rate.outcome).toBe('fitted');
    if (rate.outcome !== 'fitted') return;
    expect(rate.sends).toBe(5);
    expect(rate.recipients).toBe(1000);
    expect(rate.perRecipient).toBeCloseTo((400 + 900 + 750 + 1650 + 1500) / 1000, 6);
    expect(rate.low).toBe(4);
    expect(rate.high).toBe(6);
    expect(rate.check.judged).toBe(2);
    expect(rate.check.mape).toBeGreaterThan(0);
  });
});
