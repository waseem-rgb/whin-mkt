// M28-01: the Markov removal-effect model on known paths (no database).
import { describe, expect, it } from 'vitest';
import { allocate } from '../analytics/attribution-rules.js';
import { chainOf, collapse, conversionChance, pathWeights, readiness, removalEffects, weightsByKey } from './markov-rules.js';

describe('M28-01 data-driven attribution (Markov removal effect)', () => {
  it('drops a key repeated right after itself', () => {
    expect(collapse(['email', 'email', 'web', 'email'])).toEqual(['email', 'web', 'email']);
  });

  it('solves the textbook example: C1 → C2 → C3 converts, C1 alone and C2 → C3 do not', () => {
    const paths = [
      { keys: ['C1', 'C2', 'C3'], converted: true },
      { keys: ['C1'], converted: false },
      { keys: ['C2', 'C3'], converted: false },
    ];
    // start→C1 2/3, start→C2 1/3; C1→C2 1/2; C2→C3 1; C3→conversion 1/2: P = 2/3·1/2·1/2 + 1/3·1/2 = 1/3.
    expect(conversionChance(chainOf(paths))).toBeCloseTo(1 / 3, 10);
    const learned = removalEffects(paths);
    const effect = Object.fromEntries(learned.effects.map((item) => [item.key, item.effect]));
    expect(effect.C1).toBeCloseTo(0.5, 10);
    expect(effect.C2).toBeCloseTo(1, 10);
    expect(effect.C3).toBeCloseTo(1, 10);
    const share = Object.fromEntries(learned.effects.map((item) => [item.key, item.share]));
    expect(share.C1).toBeCloseTo(0.2, 10);
    expect(share.C2).toBeCloseTo(0.4, 10);
  });

  it('gives no weight to a key seen only on paths that never convert, and the same weight to twin keys', () => {
    const paths = [
      { keys: ['email'], converted: true },
      { keys: ['search'], converted: true },
      { keys: ['email'], converted: false },
      { keys: ['search'], converted: false },
      { keys: ['display'], converted: false },
    ];
    const weights = weightsByKey(removalEffects(paths));
    expect(weights.get('display')).toBe(0n);
    expect(weights.get('email')).toBe(weights.get('search'));
    expect(weights.get('email')! > 0n).toBe(true);
  });

  it('shares a conversion by the keys’ weights in whole numbers that add up exactly', () => {
    const weights = new Map([
      ['email', 600_000n],
      ['web', 200_000n],
    ]);
    const parts = allocate(10_000n, pathWeights(['web', 'email', 'web'], weights));
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(10_000n);
    expect(parts[1]).toBe(6_000n);
    // No key with a weight: every touchpoint counts the same.
    expect(pathWeights(['a', 'b'], new Map())).toEqual([1n, 1n]);
  });

  it('is the same every time for the same paths', () => {
    const paths = Array.from({ length: 50 }, (_, i) => ({ keys: [i % 3 ? 'a' : 'b', i % 5 ? 'c' : 'a'], converted: i % 4 === 0 }));
    expect(removalEffects(paths)).toEqual(removalEffects([...paths]));
  });

  it('says what is missing when the data is thin, and marks under 300 converting paths as early', () => {
    const few = [{ keys: ['a'], converted: true }];
    const thin = readiness(few);
    expect(thin.status).toBe('not_enough_data');
    if (thin.status === 'not_enough_data') expect(thin.missing).toEqual([
      { what: 'converting', have: 1, need: 30 },
      { what: 'non_converting', have: 0, need: 30 },
      { what: 'keys', have: 1, need: 2 },
    ]);
    const enough = [...Array.from({ length: 30 }, () => ({ keys: ['a', 'b'], converted: true })), ...Array.from({ length: 30 }, () => ({ keys: ['b'], converted: false }))];
    expect(readiness(enough)).toEqual({ status: 'ready', confidence: 'early' });
    // A placeholder ("no campaign") is not a second key.
    const placeholder = enough.map((path) => ({ ...path, keys: path.keys.map((key) => (key === 'b' ? '_none' : key)) }));
    expect(readiness(placeholder)).toEqual({ status: 'ready', confidence: 'early' });
    const withoutIt = readiness(placeholder, ['_none', '_no_touch']);
    expect(withoutIt.status === 'not_enough_data' && withoutIt.missing).toEqual([{ what: 'keys', have: 1, need: 2 }]);
  });
});
