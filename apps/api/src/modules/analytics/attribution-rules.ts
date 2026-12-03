// M10-04: the attribution models, with no database (unit-tested in attribution-rules.test.ts).
// Every figure is an integer (BigInt): a conversion's value is shared among its touchpoints by
// integer weights, and the parts always add up to exactly the value (WD-115: the remainder rule).
//  - first:    all to the first touchpoint in the window.
//  - last:     all to the last touchpoint in the window.
//  - linear:   the same share to every touchpoint.
//  - time_decay: a touchpoint's weight halves every 7 days before the conversion (WD-114).
//  - position: 40 % first, 40 % last, 20 % shared by the ones between (one touch: 100 %; two: 50/50).
//  - recorded: the lead's own campaign and source as recorded on the lead (what M08-10 counts).

export const MODELS = ['first', 'last', 'linear', 'time_decay', 'position', 'recorded'] as const;
export type Model = (typeof MODELS)[number];

export function isModel(value: unknown): value is Model {
  return typeof value === 'string' && (MODELS as readonly string[]).includes(value);
}

/** Time decay: the half-life in days (WD-114). */
export const HALF_LIFE_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * 2^(-k/7) for k = 0..6, in millionths of a millionth (10^-12), fixed (WD-114) so the weights never
 * depend on floating point. A whole week older halves the weight exactly.
 */
export const DECAY_STEPS = [1_000_000_000_000n, 905_723_664_264n, 820_335_356_008n, 742_997_144_568n, 672_950_096_316n, 609_506_827_102n, 552_044_756_837n] as const;
/** Weeks are applied as a shift from 2^MAX_WEEKS down, so no weight ever becomes 0 inside the lookback (at most 365 days = 52 weeks). */
const MAX_WEEKS = 60;

/** The time-decay weight of a touchpoint `ageMs` before the conversion (whole days, rounded down). */
export function decayWeight(ageMs: number): bigint {
  const days = Math.max(0, Math.floor(ageMs / DAY_MS));
  const weeks = Math.min(MAX_WEEKS, Math.floor(days / HALF_LIFE_DAYS));
  return DECAY_STEPS[days % HALF_LIFE_DAYS]! << BigInt(MAX_WEEKS - weeks);
}

/** A touchpoint as the models see it: when it happened (ms). The list is in time order. */
export type TimedTouch = { at: number };

/** The integer weights of each touchpoint (in the given time order) under a model. */
export function weightsOf(model: Exclude<Model, 'recorded'>, touches: readonly TimedTouch[], conversionAt: number): bigint[] {
  const n = touches.length;
  if (n === 0) return [];
  switch (model) {
    case 'first':
      return touches.map((_, index) => (index === 0 ? 1n : 0n));
    case 'last':
      return touches.map((_, index) => (index === n - 1 ? 1n : 0n));
    case 'linear':
      return touches.map(() => 1n);
    case 'time_decay':
      return touches.map((touch) => decayWeight(conversionAt - touch.at));
    case 'position': {
      if (n === 1) return [1n];
      if (n === 2) return [1n, 1n];
      // First and last 2(n-2) each, every middle one 1: of 5(n-2) that is 40 % / 40 % / 20 %.
      const end = BigInt(2 * (n - 2));
      return touches.map((_, index) => (index === 0 || index === n - 1 ? end : 1n));
    }
  }
}

/**
 * Shares `total` (an integer number of units) by `weights` so the parts add up to exactly `total`
 * (WD-115): each part is first rounded down; the units left over (fewer than the number of
 * touchpoints) go one each to the parts with the largest remainders; on equal remainders the later
 * touchpoint (closer to the conversion) comes first. Zero weights never receive anything.
 */
export function allocate(total: bigint, weights: readonly bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum <= 0n || total === 0n) return weights.map(() => 0n);
  const parts = weights.map((weight) => (total * weight) / sum);
  const remainders = weights.map((weight, index) => ({ index, rest: (total * weight) % sum }));
  let left = total - parts.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => (a.rest === b.rest ? b.index - a.index : a.rest > b.rest ? -1 : 1));
  for (const { index, rest } of remainders) {
    if (left <= 0n) break;
    if (rest === 0n) continue;
    parts[index] = parts[index]! + 1n;
    left -= 1n;
  }
  return parts;
}

/** The credits (integer units) of each touchpoint for one conversion worth `value` units. */
export function credit(model: Exclude<Model, 'recorded'>, touches: readonly TimedTouch[], conversionAt: number, value: bigint): bigint[] {
  return allocate(value, weightsOf(model, touches, conversionAt));
}

/** The touchpoints inside the lookback window: from `lookbackDays` before the conversion up to it (both ends included). */
export function inWindow<T extends TimedTouch>(touches: readonly T[], conversionAt: number, lookbackDays: number): T[] {
  const from = conversionAt - lookbackDays * DAY_MS;
  return touches.filter((touch) => touch.at >= from && touch.at <= conversionAt);
}

/** Hundredths of a count ("1.00" = one conversion): counts are shared in hundredths so the shown figures add up. */
export const COUNT_UNIT = 100n;

/** 250n → "2.50". */
export function countText(hundredths: bigint): string {
  const negative = hundredths < 0n;
  const abs = negative ? -hundredths : hundredths;
  return `${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}
