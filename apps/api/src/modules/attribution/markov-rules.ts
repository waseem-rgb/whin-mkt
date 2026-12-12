// M28-01: the data-driven attribution model, with no database (unit-tested in markov-rules.test.ts).
// A first-order Markov chain over the touchpoint keys (campaigns or channels) of real journey paths
// (WD-400):
//  - every path starts in "start", moves through its keys in time order (a key repeated right after
//    itself counts once) and ends in "conversion" (the lead reached the learned stage) or "null";
//  - the chance to convert from "start" is solved on the chain; a key's removal effect is the share
//    of that chance lost when the key is taken out (its visits go to "null");
//  - each key's weight is its removal effect; a conversion's credit is shared among the touchpoints
//    of its window by their keys' weights, in whole numbers (the same remainder rule as the other
//    models, WD-115), so the parts still add up exactly.
// The same paths always give the same result (fixed order, fixed number of iterations at most).

/** At least this many converting and this many non-converting paths, and two keys, or no figures. */
export const MIN_CONVERTING = 30;
export const MIN_NON_CONVERTING = 30;
export const MIN_KEYS = 2;
/** Below this many converting paths the model is "early: low confidence". */
export const CONFIDENT_CONVERTING = 300;
/** Weights are removal effects in millionths. */
export const WEIGHT_SCALE = 1_000_000;

export type Path = { keys: readonly string[]; converted: boolean };

const START = '\u0000start';
const CONVERSION = '\u0000conversion';
const NULL = '\u0000null';
const MAX_ITERATIONS = 10_000;
const TOLERANCE = 1e-13;

/** A path's keys with immediate repeats dropped ("email, email, web" → "email, web"). */
export function collapse(keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const key of keys) if (out[out.length - 1] !== key) out.push(key);
  return out;
}

type Chain = { states: string[]; next: Map<string, { to: string; p: number }[]> };

/** The transition probabilities counted from the paths. */
export function chainOf(paths: readonly Path[]): Chain {
  const counts = new Map<string, Map<string, number>>();
  const add = (from: string, to: string) => {
    let row = counts.get(from);
    if (!row) counts.set(from, (row = new Map()));
    row.set(to, (row.get(to) ?? 0) + 1);
  };
  for (const path of paths) {
    const keys = collapse(path.keys);
    if (!keys.length) continue;
    add(START, keys[0]!);
    for (let i = 1; i < keys.length; i++) add(keys[i - 1]!, keys[i]!);
    add(keys[keys.length - 1]!, path.converted ? CONVERSION : NULL);
  }
  const next = new Map<string, { to: string; p: number }[]>();
  for (const [from, row] of [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const total = [...row.values()].reduce((sum, n) => sum + n, 0);
    next.set(
      from,
      [...row.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([to, n]) => ({ to, p: n / total })),
    );
  }
  return { states: [...next.keys()], next };
}

/** The chance to reach "conversion" from "start", with `removed` taken out of the chain (its visits fail). */
export function conversionChance(chain: Chain, removed: string | null = null): number {
  const value = new Map<string, number>();
  for (const state of chain.states) value.set(state, 0);
  value.set(CONVERSION, 1);
  value.set(NULL, 0);
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    let change = 0;
    for (const state of chain.states) {
      if (state === removed) continue;
      let sum = 0;
      for (const { to, p } of chain.next.get(state)!) sum += to === removed ? 0 : p * (value.get(to) ?? 0);
      change = Math.max(change, Math.abs(sum - value.get(state)!));
      value.set(state, sum);
    }
    if (change < TOLERANCE) break;
  }
  return value.get(START) ?? 0;
}

export type Learned = {
  /** The chance to convert from the start, on the whole chain. */
  chance: number;
  /** Per key (sorted by key): its removal effect, 0..1, and its share of all removal effects, 0..1. */
  effects: { key: string; effect: number; share: number }[];
};

/** The removal effect of every key seen in the paths. */
export function removalEffects(paths: readonly Path[]): Learned {
  const chain = chainOf(paths);
  const keys = chain.states.filter((state) => state !== START).sort();
  const chance = conversionChance(chain);
  if (chance <= 0) return { chance: 0, effects: keys.map((key) => ({ key, effect: 0, share: 0 })) };
  const raw = keys.map((key) => ({ key, effect: Math.min(1, Math.max(0, 1 - conversionChance(chain, key) / chance)) }));
  const total = raw.reduce((sum, item) => sum + item.effect, 0);
  return { chance, effects: raw.map((item) => ({ ...item, share: total > 0 ? item.effect / total : 0 })) };
}

/** The whole-number weight of each key (millionths of its removal effect; at least 1 when the effect is above 0). */
export function weightsByKey(learned: Learned): Map<string, bigint> {
  return new Map(learned.effects.map((item) => [item.key, item.effect > 0 ? BigInt(Math.max(1, Math.round(item.effect * WEIGHT_SCALE))) : 0n]));
}

/** The weights of a conversion's touchpoint keys; when no key has a weight, every touchpoint counts the same. */
export function pathWeights(keys: readonly string[], weights: ReadonlyMap<string, bigint>): bigint[] {
  const out = keys.map((key) => weights.get(key) ?? 0n);
  return out.some((weight) => weight > 0n) ? out : keys.map(() => 1n);
}

export type Readiness =
  | { status: 'ready'; confidence: 'early' | 'normal' }
  | { status: 'not_enough_data'; missing: { what: 'converting' | 'non_converting' | 'keys'; have: number; need: number }[] };

/**
 * Whether the paths are enough to learn from (WD-400). `notKeys`: placeholder keys (no campaign, no
 * touchpoint) that are not a real campaign or channel and do not count towards the keys needed.
 */
export function readiness(paths: readonly Path[], notKeys: readonly string[] = []): Readiness {
  const converting = paths.filter((path) => path.converted).length;
  const nonConverting = paths.length - converting;
  const keys = new Set(paths.flatMap((path) => path.keys).filter((key) => !notKeys.includes(key))).size;
  const missing: { what: 'converting' | 'non_converting' | 'keys'; have: number; need: number }[] = [];
  if (converting < MIN_CONVERTING) missing.push({ what: 'converting', have: converting, need: MIN_CONVERTING });
  if (nonConverting < MIN_NON_CONVERTING) missing.push({ what: 'non_converting', have: nonConverting, need: MIN_NON_CONVERTING });
  if (keys < MIN_KEYS) missing.push({ what: 'keys', have: keys, need: MIN_KEYS });
  if (missing.length) return { status: 'not_enough_data', missing };
  return { status: 'ready', confidence: converting < CONFIDENT_CONVERTING ? 'early' : 'normal' };
}
