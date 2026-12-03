// M10-04: each attribution model and the remainder rule (WD-114, WD-115), with no database.
import { describe, expect, it } from 'vitest';
import { allocate, countText, credit, DECAY_STEPS, decayWeight, inWindow, isModel, MODELS, weightsOf } from './attribution-rules.js';

const DAY = 86_400_000;
const at = (daysBefore: number, conversion = 100 * DAY) => ({ at: conversion - daysBefore * DAY });
const conversion = 100 * DAY;
const sum = (parts: bigint[]) => parts.reduce((a, b) => a + b, 0n);

describe('attribution models (M10-04)', () => {
  const four = [at(20), at(14), at(8), at(1)];

  it('first touch gives everything to the first touchpoint', () => {
    expect(credit('first', four, conversion, 9000000n)).toEqual([9000000n, 0n, 0n, 0n]);
  });

  it('last touch gives everything to the last touchpoint', () => {
    expect(credit('last', four, conversion, 9000000n)).toEqual([0n, 0n, 0n, 9000000n]);
  });

  it('linear shares equally; the remainder goes to the latest touchpoints first', () => {
    expect(credit('linear', four, conversion, 100n)).toEqual([25n, 25n, 25n, 25n]);
    // 100 hundredths among 3: 33 each, 1 left → the last touchpoint.
    expect(credit('linear', [at(3), at(2), at(1)], conversion, 100n)).toEqual([33n, 33n, 34n]);
    // 2 left among 3 equal remainders → the last two.
    expect(credit('linear', [at(3), at(2), at(1)], conversion, 101n)).toEqual([33n, 34n, 34n]);
  });

  it('position-based is 40 / 20 / 40, 50 / 50 for two, all for one', () => {
    expect(credit('position', [at(5)], conversion, 100n)).toEqual([100n]);
    expect(credit('position', [at(5), at(1)], conversion, 100n)).toEqual([50n, 50n]);
    expect(credit('position', [at(5), at(3), at(1)], conversion, 100n)).toEqual([40n, 20n, 40n]);
    expect(credit('position', four, conversion, 100n)).toEqual([40n, 10n, 10n, 40n]);
    // Five touchpoints: 20 % shared by three middle ones (6.67 each): remainder to the later ones.
    const five = credit('position', [at(9), at(7), at(5), at(3), at(1)], conversion, 10000n);
    expect(five).toEqual([4000n, 666n, 667n, 667n, 4000n]);
    expect(sum(five)).toBe(10000n);
  });

  it('time decay halves the weight every 7 days (whole days before the conversion)', () => {
    expect(decayWeight(0)).toBe(decayWeight(DAY - 1));
    expect(decayWeight(7 * DAY) * 2n).toBe(decayWeight(0));
    expect(decayWeight(14 * DAY) * 4n).toBe(decayWeight(0));
    expect(decayWeight(3 * DAY) * 2n).toBe(decayWeight(10 * DAY) * 4n);
    expect(DECAY_STEPS).toHaveLength(7);
    // A touch today and one 7 days ago: 2 : 1 → 66.67 % / 33.33 % of 100.00.
    expect(credit('time_decay', [at(7), at(0)], conversion, 10000n)).toEqual([3333n, 6667n]);
    // Never a float: the same inputs always give the same integers.
    expect(credit('time_decay', four, conversion, 4500000n)).toEqual(credit('time_decay', four, conversion, 4500000n));
    expect(sum(credit('time_decay', four, conversion, 4500001n))).toBe(4500001n);
  });

  it('the parts always add up to exactly the value, for every model and many shapes', () => {
    for (const model of MODELS) {
      if (model === 'recorded') continue;
      for (let n = 1; n <= 9; n++) {
        const touches = Array.from({ length: n }, (_, index) => at(n * 3 - index * 3 + (index % 2)));
        for (const value of [1n, 7n, 100n, 333n, 9999999n, 123456789012n]) {
          const parts = credit(model, touches, conversion, value);
          expect(sum(parts)).toBe(value);
          expect(parts.every((part) => part >= 0n)).toBe(true);
        }
      }
    }
  });

  it('allocate: zero weights get nothing, a zero total or no weight gives zeros', () => {
    expect(allocate(10n, [0n, 1n, 0n])).toEqual([0n, 10n, 0n]);
    expect(allocate(0n, [1n, 1n])).toEqual([0n, 0n]);
    expect(allocate(10n, [0n, 0n])).toEqual([0n, 0n]);
    // Largest remainder first: 10 by 1:2 → 3.33 / 6.67 → 3 / 7.
    expect(allocate(10n, [1n, 2n])).toEqual([3n, 7n]);
  });

  it('weights of no touchpoints are empty; the lookback keeps both window ends', () => {
    expect(weightsOf('linear', [], conversion)).toEqual([]);
    const touches = [at(31), at(30), at(0), { at: conversion + 1 }];
    expect(inWindow(touches, conversion, 30)).toEqual([at(30), at(0)]);
  });

  it('model names and count text', () => {
    expect(isModel('linear')).toBe(true);
    expect(isModel('data_driven')).toBe(false);
    expect(countText(250n)).toBe('2.50');
    expect(countText(5n)).toBe('0.05');
  });
});
