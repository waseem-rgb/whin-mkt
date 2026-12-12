// M27-04: bandit mode (WD-386). Pure: the shares of a bandit from the results so far — Thompson
// sampling on Beta(1 + successes, 1 + failures) posteriors (the M26 pattern, seeded so the same data
// and step give the same shares), with a floor for every arm — the waves of a bandit A/B test, and
// whole people per arm. No database, no clock.
import { type ArmFigures, bayesOf } from './stats-rules.js';

/** Every arm keeps at least this share while a bandit runs. */
export const BANDIT_FLOOR = 0.1;
/** A bandit A/B test sends its test group in this many waves across the wait. */
export const WAVES = 4;
/** Page and offer bandits recompute their shares this often. */
export const RECOMPUTE_MS = 60 * 60_000;

/**
 * The shares for the next wave or period: the floor for every arm, the rest by each arm's
 * probability to be best (Thompson sampling, seeded by test and step). With no results yet: even.
 */
export function banditShares(arms: readonly ArmFigures[], seed: string, floor = BANDIT_FLOOR): number[] {
  const k = arms.length;
  if (k === 0) return [];
  const even = arms.map(() => 1 / k);
  if (k * floor >= 1 || arms.every((arm) => arm.n === 0)) return even;
  const bayes = bayesOf(arms, seed);
  const spare = 1 - k * floor;
  const shares = arms.map((arm) => floor + spare * (bayes.probBest[arm.label] ?? 0));
  const total = shares.reduce((sum, share) => sum + share, 0);
  return shares.map((share) => Number((share / total).toFixed(6)));
}

/** People per wave: as even as whole people allow, the first waves taking the remainder. */
export function waveSizes(total: number, waves = WAVES): number[] {
  const base = Math.floor(total / waves);
  return Array.from({ length: waves }, (_, index) => base + (index < total - base * waves ? 1 : 0));
}

/** Whole people per arm for a wave (largest remainder; ties to the earlier arm). */
export function countsOf(n: number, shares: readonly number[]): number[] {
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (n <= 0 || total <= 0) return shares.map(() => 0);
  const exact = shares.map((share) => (n * share) / total);
  const counts = exact.map(Math.floor);
  let left = n - counts.reduce((sum, c) => sum + c, 0);
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const item of order) {
    if (left <= 0) break;
    counts[item.index]! += 1;
    left -= 1;
  }
  return counts;
}

/** When wave k (1-based) of a bandit A/B test goes: spread evenly across the wait. */
export function waveAt(start: Date, waitHours: number, wave: number, waves = WAVES): Date {
  return new Date(start.getTime() + ((wave - 1) * waitHours * 3_600_000) / waves);
}
