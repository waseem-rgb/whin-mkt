// M24-06: plain-language explanations, the pure part (WD-278). Exact Shapley values: each input's
// share of the gap between this person's result and a reference person's, averaged over every
// order in which the inputs could be switched from the reference's value to this person's. The
// shares add up exactly to the gap.
//  - Conversion / churn scores (M17, linear in the log-odds): reference = the average person (every
//    standardised feature at its mean); shares in score points (0–100).
//  - Lifetime value (BG/NBD + Gamma-Gamma): inputs = purchases, weeks since the last purchase, weeks
//    as a customer and average order value; reference = the typical customer (medians); shares in money.
//  - Next purchase: inputs = the person's usual gap, how many gaps it is based on and days since the
//    last purchase; reference = the typical repeat buyer; shares in days until the next purchase.
import { type Feature, type FeatureValues, type ModelParams, transform } from '../autopilot/predict-rules.js';
import { type ClvParams, expectedPurchases, expectedValue, HORIZON_WEEKS, type History, type Summary } from './clv-rules.js';
import { type NextPurchaseParams, purchaseDays, SHRINK } from './next-purchase-rules.js';
import { median, round } from './numeric.js';

export const MAX_INPUTS = 12;

/** Exact Shapley values of `value` (a function of which inputs take the person's value, as a bit mask). */
export function shapley(n: number, value: (mask: number) => number): number[] {
  if (n > MAX_INPUTS) throw new Error('Too many inputs for exact Shapley values');
  const values = Array.from({ length: 1 << n }, (_, mask) => value(mask));
  const factorial = [1];
  for (let k = 1; k <= n; k += 1) factorial.push(factorial[k - 1]! * k);
  const bits = (mask: number) => {
    let count = 0;
    for (let rest = mask; rest; rest &= rest - 1) count += 1;
    return count;
  };
  return Array.from({ length: n }, (_, i) => {
    let total = 0;
    for (let mask = 0; mask < 1 << n; mask += 1) {
      if (mask & (1 << i)) continue;
      const size = bits(mask);
      total += ((factorial[size]! * factorial[n - size - 1]!) / factorial[n]!) * (values[mask | (1 << i)]! - values[mask]!);
    }
    return total;
  });
}

export type Share<K extends string> = { input: K; value: number | null; reference: number | null; amount: number };
export type Explanation<K extends string> = { result: number; reference: number; shares: Share<K>[] };

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const byAmount = <K extends string>(a: Share<K>, b: Share<K>) => Math.abs(b.amount) - Math.abs(a.amount) || a.input.localeCompare(b.input);

/** A conversion or churn score against the average person, in score points. */
export function explainScore(params: ModelParams, values: FeatureValues): Explanation<Feature> {
  const used = params.features
    .map((feature) => ({ feature, weight: params.weights[feature] ?? 0, z: (transform(feature, values[feature] ?? 0) - params.means[feature]!) / (params.stds[feature] || 1) }))
    .filter((item) => item.weight !== 0 && item.z !== 0);
  const at = (mask: number) => 100 * sigmoid(params.intercept + used.reduce((sum, item, i) => sum + (mask & (1 << i) ? item.weight * item.z : 0), 0));
  const shares = shapley(used.length, at);
  return {
    result: round(at((1 << used.length) - 1), 2),
    reference: round(at(0), 2),
    shares: used.map((item, i) => ({ input: item.feature, value: values[item.feature] ?? 0, reference: null, amount: round(shares[i]!, 2) })).sort(byAmount),
  };
}

export const CLV_INPUTS = ['purchases', 'weeksSinceLast', 'weeksAsCustomer', 'averageOrder'] as const;
export type ClvInput = (typeof CLV_INPUTS)[number];
export type ClvReference = Pick<Summary, 'x' | 'tx' | 'T' | 'm'>;

/** 12-month value of a person against the typical customer, in money. */
export function explainClv(params: ClvParams, person: ClvReference, typical: ClvReference): Explanation<ClvInput> {
  const own = [person.x, person.T - person.tx, person.T, person.m];
  const ref = [typical.x, typical.T - typical.tx, typical.T, typical.m];
  const at = (mask: number) => {
    const pick = (i: number) => (mask & (1 << i) ? own[i] : ref[i]);
    const x = pick(0) as number;
    const T = pick(2) as number;
    const tx = x > 0 ? Math.min(T, Math.max(0, T - (pick(1) as number))) : 0;
    return expectedPurchases(params.bgnbd, { x, tx, T }, HORIZON_WEEKS) * expectedValue(params.gg, x, pick(3) as number | null);
  };
  const shares = shapley(4, at);
  return {
    result: round(at(15), 2),
    reference: round(at(0), 2),
    shares: CLV_INPUTS.map((input, i) => ({ input, value: own[i] === null ? null : round(own[i] as number, 2), reference: ref[i] === null ? null : round(ref[i] as number, 2), amount: round(shares[i]!, 2) })).sort(byAmount),
  };
}

export const NEXT_INPUTS = ['usualGap', 'gapsSeen', 'daysSinceLast'] as const;
export type NextInput = (typeof NEXT_INPUTS)[number];
export type NextReference = { usualGap: number; gapsSeen: number; daysSinceLast: number };

/** A person's next-purchase inputs (null with fewer than two purchase days). */
export function nextInputsOf(history: History, endDay: number): NextReference | null {
  const days = purchaseDays(history, endDay);
  if (days.length < 2) return null;
  return { usualGap: (days.at(-1)! - days[0]!) / (days.length - 1), gapsSeen: days.length - 1, daysSinceLast: endDay - days.at(-1)! };
}

/** The typical repeat buyer (medians), stored with the next-purchase model. */
export function typicalNext(histories: History[], endDay: number): NextReference | null {
  const all = histories.map((history) => nextInputsOf(history, endDay)).filter((one): one is NextReference => one !== null);
  if (!all.length) return null;
  return { usualGap: median(all.map((one) => one.usualGap)), gapsSeen: median(all.map((one) => one.gapsSeen)), daysSinceLast: median(all.map((one) => one.daysSinceLast)) };
}

/** Days until the next purchase (negative: overdue) against the typical repeat buyer. */
export function explainNext(params: NextPurchaseParams, person: NextReference, typical: NextReference): Explanation<NextInput> {
  const own = [person.usualGap, person.gapsSeen, person.daysSinceLast];
  const ref = [typical.usualGap, typical.gapsSeen, typical.daysSinceLast];
  const at = (mask: number) => {
    const pick = (i: number) => (mask & (1 << i) ? own[i]! : ref[i]!);
    const gap = (pick(1) * pick(0) + SHRINK * params.typicalGapDays) / (pick(1) + SHRINK);
    return gap - pick(2);
  };
  const shares = shapley(3, at);
  return {
    result: round(at(7), 1),
    reference: round(at(0), 1),
    shares: NEXT_INPUTS.map((input, i) => ({ input, value: round(own[i]!, 1), reference: round(ref[i]!, 1), amount: round(shares[i]!, 1) })).sort(byAmount),
  };
}
