// M24-02: next purchase (shrinkage, window, overdue, holdout), product affinity (support, lift,
// suggestions with reasons, leave-last-out holdout against best sellers) and discount sensitivity
// (shrinkage, bands, AUC holdout) — and each one's refusals.
import { describe, expect, it } from 'vitest';
import { fitAffinity, favouriteOf, MAX_PAIRS_PER_PRODUCT, MAX_PRODUCTS, PARAMS_BUDGET, productKey, type ProductHistory, suggestionsFor } from './affinity-rules.js';
import type { History } from './clv-rules.js';
import { type DealHistory, fitDiscount, sensitivityOf, usedDiscount } from './discount-rules.js';
import { fitNextPurchase, nextPurchaseOf } from './next-purchase-rules.js';
import { random } from './simulate.js';

const END = 20_000;

describe('Next purchase (M24-02)', () => {
  it('the gap is pulled towards the company’s typical gap; past the window the person is overdue', () => {
    const one: History = { id: 'a', purchases: [{ day: END - 100, amount: 1 }, { day: END - 90, amount: 1 }] };
    // Own gap 10, company 30, weight 2: (10 + 2·30) / 3 ≈ 23.
    expect(nextPurchaseOf({ typicalGapDays: 30 }, one, END)).toMatchObject({ lastDay: END - 90, gapDays: 23, expectedDay: END - 67, fromDay: END - 79, toDay: END - 55, status: 'overdue', purchases: 2 });
    const regular: History = { id: 'b', purchases: [0, 30, 60, 90, 120].map((d) => ({ day: END - 120 + d, amount: 1 })) };
    expect(nextPurchaseOf({ typicalGapDays: 30 }, regular, END)).toMatchObject({ expectedDay: END + 30, fromDay: END + 15, toDay: END + 45, status: 'upcoming' });
    expect(nextPurchaseOf({ typicalGapDays: 30 }, { id: 'c', purchases: [{ day: END - 5, amount: 1 }] }, END)).toBeNull();
  });

  it('regular buyers are predicted well on the holdout; too few repeat buyers refuses', () => {
    const rand = random(5);
    const histories: History[] = Array.from({ length: 120 }, (_, i) => {
      const gap = 20 + (i % 5) * 10;
      const days: number[] = [];
      for (let day = END - 700 + Math.floor(rand() * gap); day <= END; day += gap + Math.round((rand() - 0.5) * 6)) days.push(day);
      return { id: `p${i}`, purchases: days.map((day) => ({ day, amount: 10 })) };
    });
    const fit = fitNextPurchase(histories, END);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(fit.metrics.holdout.judged).toBeGreaterThanOrEqual(20);
    expect(fit.metrics.holdout.hitRate).toBeGreaterThan(0.8);
    expect(fit.metrics.holdout.hitRate).toBeGreaterThanOrEqual(fit.metrics.holdout.baselineHitRate);
    expect(fit.metrics.holdout.meanErrorDays).toBeLessThan(8);
    expect(fitNextPurchase(histories.slice(0, 10), END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_repeat_buyers', have: 10, need: 20 } });
  });
});

describe('Product affinity (M24-02)', () => {
  // Kurta buyers also buy dupattas; saree buyers buy blouses; some buy it early, some last. Everyone
  // also has one popular unrelated product and some a bag.
  const histories: ProductHistory[] = Array.from({ length: 120 }, (_, i) => {
    const pair = i % 2 === 0 ? ['Blue Kurta', 'Dupatta'] : ['Silk Saree', 'Blouse'];
    const purchases = [{ day: 1, product: i % 10 === 0 ? ' blue  kurta ' : pair[0]! }, { day: 2, product: `Popular ${i % 3}` }];
    if (i % 4 < 2) purchases.push({ day: 20, product: pair[1]! });
    else {
      purchases.push({ day: 5, product: pair[1]! });
      if (i % 3 !== 0) purchases.push({ day: 20, product: 'Bag' });
    }
    return { id: `c${i}`, purchases };
  });

  it('suggests what people who bought the same things also bought, with the reason and the lift', () => {
    const fit = fitAffinity(histories);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(fit.metrics.products).toBe(8);
    const suggestions = suggestionsFor(fit.params, new Set([productKey('Blue Kurta')]));
    expect(suggestions[0]).toMatchObject({ product: 'Dupatta', because: ['Blue Kurta'] });
    expect(suggestions[0]!.lift).toBeGreaterThan(1.5);
    expect(suggestions.map((one) => one.product)).not.toContain('Blue Kurta');
    // Leave-last-out: the hidden second item is found far more often than by best sellers.
    expect(fit.metrics.holdout.hitRate).toBeGreaterThan(0.8);
    expect(fit.metrics.holdout.hitRate).toBeGreaterThan(fit.metrics.holdout.baselineHitRate);
    expect(favouriteOf({ id: 'x', purchases: [{ day: 1, product: 'Bag' }, { day: 2, product: ' bag' }, { day: 3, product: 'Blouse' }] })).toBe('Bag');
  });

  it('refuses with too few customers with product names, or too few products bought by 3 people', () => {
    expect(fitAffinity(histories.slice(0, 10))).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_customers_with_products', have: 10, need: 30 } });
    const single = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, purchases: [{ day: 1, product: 'Only thing' }, { day: 2, product: `Unique ${i}` }] }));
    expect(fitAffinity(single)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_products', have: 1, need: 3 } });
  });

  it('300 products and 2,000 customers: the model stays well under its 200,000-character column (review issue 5)', () => {
    const rand = random(5);
    const name = (n: number) => `Handwoven cotton product number ${n} in the long catalogue name style`;
    const big: ProductHistory[] = Array.from({ length: 2000 }, (_, i) => ({ id: `b${i}`, purchases: Array.from({ length: 12 }, (_, n) => ({ day: n + 1, product: name(Math.floor(rand() * 300)) })) }));
    const fit = fitAffinity(big);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(JSON.stringify(fit.params).length).toBeLessThanOrEqual(PARAMS_BUDGET);
    expect(Object.keys(fit.params.counts).length).toBeLessThanOrEqual(MAX_PRODUCTS);
    // Each product keeps at most its strongest pairs (a pair stays when strong for either side).
    const per = new Map<string, number>();
    for (const key of Object.keys(fit.params.pairs)) for (const product of key.split('\u0001')) per.set(product, (per.get(product) ?? 0) + 1);
    expect(Object.keys(fit.params.pairs).length).toBeLessThanOrEqual(MAX_PRODUCTS * MAX_PAIRS_PER_PRODUCT);
    expect(Object.keys(fit.params.pairs).length).toBeGreaterThan(0);
    // Still suggests from what is kept.
    expect(suggestionsFor(fit.params, new Set([productKey(name(1))])).length).toBeGreaterThan(0);
  });
});

describe('Discount sensitivity (M24-02)', () => {
  it('reads a discount from the purchase record', () => {
    expect(usedDiscount({ discount: '150.00' })).toBe(true);
    expect(usedDiscount({ discount: '0.00' })).toBe(false);
    expect(usedDiscount({ coupon: 'DIWALI10' })).toBe(true);
    expect(usedDiscount({ item: 'Bag' })).toBe(false);
    expect(usedDiscount(null)).toBe(false);
  });

  it('shrinks towards the company share, bands, and ranks the holdout purchases (AUC)', () => {
    expect(sensitivityOf({ companyShare: 0.25 }, { id: 'a', purchases: [true, true, true, true].map((discounted, d) => ({ day: d, discounted })) }, END)).toEqual({ share: 0.625, band: 'high', purchases: 4, discounted: 4 });
    expect(sensitivityOf({ companyShare: 0.25 }, { id: 'b', purchases: [false, false, false, false, false, false].map((discounted, d) => ({ day: d, discounted })) }, END)).toMatchObject({ band: 'low', share: 0.1 });
    expect(sensitivityOf({ companyShare: 0.25 }, { id: 'c', purchases: [{ day: 1, discounted: true }] }, END)).toBeNull();
    const rand = random(11);
    const histories: DealHistory[] = Array.from({ length: 100 }, (_, i) => {
      const hunter = i % 3 === 0;
      return { id: `d${i}`, purchases: Array.from({ length: 8 }, (_, n) => ({ day: END - 400 + n * 50, discounted: rand() < (hunter ? 0.85 : 0.1) })) };
    });
    const fit = fitDiscount(histories, END);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(fit.metrics.holdout.auc).toBeGreaterThan(0.75);
    expect(fit.metrics.companyShare).toBeGreaterThan(0.2);
    const noDeals = histories.map((history) => ({ ...history, purchases: history.purchases.map((purchase) => ({ ...purchase, discounted: false })) }));
    expect(fitDiscount(noDeals, END)).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_discounted_purchases', have: 0, need: 10 } });
  });
});
