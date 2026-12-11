// M24-01: the lifetime-value maths — the published worked example, recovery of known parameters
// from simulated customers, the holdout check, the refusals and the bands.
import { describe, expect, it } from 'vitest';
import { bandsOf, clvOf, expectedPurchases, expectedValue, fitBgNbd, fitClv, type History, pAlive, summarise } from './clv-rules.js';
import { hyp2f1, lgamma, nelderMead } from './numeric.js';
import { simulateCustomers } from './simulate.js';

const END = 20_000;

describe('Lifetime value maths (M24-01)', () => {
  it('the numeric helpers: lnΓ, ₂F₁ and Nelder-Mead', () => {
    expect(lgamma(5)).toBeCloseTo(Math.log(24), 10);
    expect(lgamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 10);
    // ₂F₁(1, 1; 2; z) = −ln(1 − z) / z
    expect(hyp2f1(1, 1, 2, 0.5)).toBeCloseTo(-Math.log(0.5) / 0.5, 10);
    const rosen = nelderMead((x) => (1 - x[0]!) ** 2 + 100 * (x[1]! - x[0]! ** 2) ** 2, [-1, 1], { maxIterations: 5000, tolerance: 1e-14 });
    expect(rosen.x[0]).toBeCloseTo(1, 3);
    expect(rosen.x[1]).toBeCloseTo(1, 3);
  });

  it('BG/NBD reproduces the worked example of Fader, Hardie & Lee (2005)', () => {
    // CDNOW parameters; a customer with 2 repeat purchases, the last at 30.43 weeks, observed 38.86 weeks: 1.226 in the next 39 weeks.
    const params = { r: 0.243, alpha: 4.414, a: 0.793, b: 2.426 };
    expect(expectedPurchases(params, { x: 2, tx: 30.43, T: 38.86 }, 39)).toBeCloseTo(1.226, 2);
    expect(pAlive(params, { x: 0, tx: 0, T: 38.86 })).toBe(1);
    expect(pAlive(params, { x: 2, tx: 30.43, T: 38.86 })).toBeGreaterThan(pAlive(params, { x: 2, tx: 5, T: 38.86 }));
    expect(expectedPurchases(params, { x: 2, tx: 30.43, T: 38.86 }, 0)).toBe(0);
  });

  it('a fit recovers the parameters customers were simulated with, and the holdout check is close', () => {
    const truth = { r: 0.6, alpha: 8, a: 0.9, b: 3, p: 6, q: 4, v: 15 };
    const purchases = simulateCustomers({ customers: 2500, seed: 7, endDay: END, spanDays: 600, ...truth }, 0);
    const summaries = purchases.map((list) => summarise(list, END)!).filter((s) => s.T > 0);
    const fit = fitBgNbd(summaries);
    expect(fit.r).toBeGreaterThan(truth.r * 0.7);
    expect(fit.r).toBeLessThan(truth.r * 1.4);
    expect(fit.r / fit.alpha).toBeGreaterThan((truth.r / truth.alpha) * 0.75);
    expect(fit.r / fit.alpha).toBeLessThan((truth.r / truth.alpha) * 1.3);
    expect(fit.a / (fit.a + fit.b)).toBeGreaterThan((truth.a / (truth.a + truth.b)) * 0.6);
    expect(fit.a / (fit.a + fit.b)).toBeLessThan((truth.a / (truth.a + truth.b)) * 1.5);

    const histories: History[] = purchases.map((list, i) => ({ id: `c${i}`, purchases: list }));
    const result = fitClv(histories, END);
    expect(result.outcome).toBe('fitted');
    if (result.outcome !== 'fitted') return;
    const holdout = result.metrics.holdout;
    expect(holdout.days).toBe(180);
    expect(Math.abs(holdout.purchasesErrorPct!)).toBeLessThan(20);
    // The model beats "same rate as before" (it knows people stop buying).
    expect(holdout.mae).toBeLessThan(holdout.baselineMae);
    // Spend per purchase: the population mean is near the truth (p·γ / (q − 1) = 6·15/3 = 30).
    expect(expectedValue(result.params.gg, 0, null)).toBeGreaterThan(22);
    expect(expectedValue(result.params.gg, 0, null)).toBeLessThan(40);
    // The same data gives the same model.
    const again = fitClv(histories, END);
    expect(again).toEqual(result);
  });

  it('a recent frequent buyer is worth more than one who stopped long ago', () => {
    const params = { bgnbd: { r: 0.6, alpha: 8, a: 0.9, b: 3 }, gg: { p: 6, q: 4, v: 15 }, endDay: END };
    const loyal = clvOf(params, [0, 30, 60, 90, 120, 150].map((d) => ({ day: END - 160 + d, amount: 40 })), END)!;
    const lapsed = clvOf(params, [0, 30, 60].map((d) => ({ day: END - 700 + d, amount: 40 })), END)!;
    expect(loyal.spend12m).toBeGreaterThan(lapsed.spend12m);
    expect(loyal.pAlive).toBeGreaterThan(lapsed.pAlive);
    expect(loyal.inputs).toMatchObject({ x: 5, avgValue: 40 });
    expect(clvOf(params, [{ day: END + 5, amount: 10 }], END)).toBeNull();
    // Same-day purchases are one purchase with their amounts added.
    expect(summarise([{ day: 1, amount: 10 }, { day: 1, amount: 5 }, { day: 8, amount: 20 }], 15)).toMatchObject({ x: 1, m: 20, tx: 1, T: 2 });
  });

  it('refuses with too few customers, repeat buyers or too little history, saying what is missing', () => {
    const few = Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, purchases: [{ day: END - 400, amount: 10 }, { day: END - 100, amount: 10 }] }));
    expect(fitClv(few, END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_customers', have: 20, need: 50 } });
    const oneOff = Array.from({ length: 60 }, (_, i) => ({ id: `o${i}`, purchases: [{ day: END - 400 + i, amount: 10 }] }));
    expect(fitClv(oneOff, END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_repeat_buyers', have: 0, need: 10 } });
    const young = Array.from({ length: 60 }, (_, i) => ({ id: `y${i}`, purchases: [{ day: END - 200, amount: 10 }, { day: END - 100 + (i % 50), amount: 10 }] }));
    expect(fitClv(young, END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_little_history', have: 200, need: 365 } });
  });

  it('bands: the top 20% are top, the bottom 30% low', () => {
    const bands = bandsOf(Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, spend: i * 10 })));
    expect([...bands.entries()].filter(([, band]) => band === 'top').map(([id]) => id).sort()).toEqual(['p8', 'p9']);
    expect([...bands.entries()].filter(([, band]) => band === 'low').map(([id]) => id).sort()).toEqual(['p0', 'p1', 'p2']);
  });
});
