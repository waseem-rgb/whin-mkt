// M24-01: customer lifetime value, the pure part (WD-270, WD-271).
//  - How often and how long people keep buying: BG/NBD (Fader, Hardie & Lee 2005). Each customer is
//    summarised by x (repeat purchase days), t_x (weeks from the first to the last purchase) and T
//    (weeks from the first purchase to the end of the data). Four parameters (r, α, a, b) are
//    fitted by maximum likelihood over all customers.
//  - How much they spend per purchase: Gamma-Gamma (Fader, Hardie & Lee 2005b) on the mean value of
//    each repeat buyer's repeat purchases (p, q, γ).
//  - Lifetime value = expected purchases in the next 52 weeks × expected value per purchase. No
//    discounting (one year ahead; WD-271).
//  - Honest about accuracy: the model is first fitted on the data up to a cut-off HOLDOUT_DAYS ago
//    and checked against what people really bought after it, next to a naive "same rate as before"
//    baseline. With too little data it refuses (and says what is missing).
//  - Purchases on the same day count as one purchase (their amounts add up), as the method expects.
import { lgamma, hyp2f1, median, nelderMead, round } from './numeric.js';

export const DAY_MS = 86_400_000;
export const HOLDOUT_DAYS = 180;
export const MIN_HISTORY_DAYS = 365;
export const MIN_CUSTOMERS = 50;
export const MIN_REPEAT_BUYERS = 10;
export const HORIZON_WEEKS = 52;
/** The top 20% of predicted spend is "top", the bottom 30% "low", the rest "middle". */
export const TOP_SHARE = 0.2;
export const LOW_SHARE = 0.3;

export type Purchase = { day: number; amount: number };
export type History = { id: string; purchases: Purchase[] };
export type Summary = { x: number; tx: number; T: number; m: number | null; firstDay: number; lastDay: number };
export type BgNbd = { r: number; alpha: number; a: number; b: number };
export type GammaGamma = { p: number; q: number; v: number };
export type ClvParams = { bgnbd: BgNbd; gg: GammaGamma; endDay: number };
export type Refusal = { code: 'too_few_customers' | 'too_few_repeat_buyers' | 'too_little_history' | 'model_did_not_fit'; have: number; need: number };
export type HoldoutMetrics = {
  cutoff: string;
  days: number;
  customers: number;
  predictedPurchases: number;
  actualPurchases: number;
  /** (predicted − actual) / actual, as a percentage (signed). */
  purchasesErrorPct: number | null;
  /** Mean absolute error per person (purchases in the holdout window). */
  mae: number;
  /** The same for the naive "same rate as before" forecast. */
  baselineMae: number;
  predictedSpend: string;
  actualSpend: string;
  spendErrorPct: number | null;
};
export type ClvMetrics = { customers: number; repeatBuyers: number; leftOutOtherCurrency: number; frequencySpendCorrelation: number | null; holdout: HoldoutMetrics };
export type ClvFit = { outcome: 'fitted'; params: ClvParams; metrics: ClvMetrics } | { outcome: 'refused'; refusal: Refusal; counts: { customers: number; repeatBuyers: number; historyDays: number } };

export const dayOf = (at: Date) => Math.floor(at.getTime() / DAY_MS);
export const dateOfDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** One customer's summary at the end day (purchases after it are ignored). */
export function summarise(purchases: Purchase[], endDay: number): Summary | null {
  const byDay = new Map<number, number>();
  for (const purchase of purchases) if (purchase.day <= endDay) byDay.set(purchase.day, (byDay.get(purchase.day) ?? 0) + purchase.amount);
  if (!byDay.size) return null;
  const days = [...byDay.keys()].sort((p, q) => p - q);
  const firstDay = days[0]!;
  const lastDay = days.at(-1)!;
  const repeats = days.slice(1).map((day) => byDay.get(day)!);
  return { x: repeats.length, tx: (lastDay - firstDay) / 7, T: (endDay - firstDay) / 7, m: repeats.length ? repeats.reduce((s, v) => s + v, 0) / repeats.length : null, firstDay, lastDay };
}

// ------------------------------------------------------------------ BG/NBD

function logSumExp(p: number, q: number): number {
  const top = Math.max(p, q);
  return top + Math.log(Math.exp(p - top) + Math.exp(q - top));
}

/** The log-likelihood of one summary. */
export function bgnbdLogLikelihood(params: BgNbd, s: Pick<Summary, 'x' | 'tx' | 'T'>): number {
  const { r, alpha, a, b } = params;
  const { x, tx, T } = s;
  const head = lgamma(r + x) - lgamma(r) + r * Math.log(alpha) + lgamma(a + b) + lgamma(b + x) - lgamma(b) - lgamma(a + b + x);
  const a3 = -(r + x) * Math.log(alpha + T);
  if (x === 0) return head + a3;
  const a4 = Math.log(a) - Math.log(b + x - 1) - (r + x) * Math.log(alpha + tx);
  return head + logSumExp(a3, a4);
}

/** Fits r, α, a, b by maximum likelihood (log-parameters, a tiny penalty keeps them finite). */
export function fitBgNbd(summaries: Pick<Summary, 'x' | 'tx' | 'T'>[]): BgNbd & { logLikelihood: number } {
  // Same (x, t_x, T) rows count once with a weight: much faster on real data.
  const groups = new Map<string, { s: Pick<Summary, 'x' | 'tx' | 'T'>; n: number }>();
  for (const s of summaries) {
    const key = `${s.x}:${s.tx.toFixed(4)}:${s.T.toFixed(4)}`;
    const group = groups.get(key);
    if (group) group.n += 1;
    else groups.set(key, { s, n: 1 });
  }
  const rows = [...groups.values()];
  const toParams = (theta: number[]): BgNbd => ({ r: Math.exp(theta[0]!), alpha: Math.exp(theta[1]!), a: Math.exp(theta[2]!), b: Math.exp(theta[3]!) });
  const objective = (theta: number[]) => {
    if (theta.some((value) => Math.abs(value) > 20)) return Number.POSITIVE_INFINITY;
    const params = toParams(theta);
    let total = 0;
    for (const row of rows) total += row.n * bgnbdLogLikelihood(params, row.s);
    return -total / summaries.length + 1e-4 * theta.reduce((sum, value) => sum + value * value, 0);
  };
  const meanT = summaries.reduce((sum, s) => sum + s.T, 0) / summaries.length;
  let best = nelderMead(objective, [0, Math.log(Math.max(1, meanT / 4)), 0, 0], { step: 1, maxIterations: 3000 });
  // A restart from the best point avoids a simplex that collapsed early.
  best = nelderMead(objective, best.x, { step: 0.3, maxIterations: 3000 });
  const params = toParams(best.x);
  return { ...params, logLikelihood: -best.value * summaries.length };
}

/** P(still active | x, t_x, T). */
export function pAlive(params: BgNbd, s: Pick<Summary, 'x' | 'tx' | 'T'>): number {
  if (s.x === 0) return 1;
  const { r, alpha, a, b } = params;
  return 1 / (1 + (a / (b + s.x - 1)) * ((alpha + s.T) / (alpha + s.tx)) ** (r + s.x));
}

/** E[purchases in the next t weeks | x, t_x, T]. */
export function expectedPurchases(params: BgNbd, s: Pick<Summary, 'x' | 'tx' | 'T'>, t: number): number {
  if (t <= 0) return 0;
  const { r, alpha, b } = params;
  // The formula divides by a − 1: a hair away from 1 changes nothing measurable.
  const a = Math.abs(params.a - 1) < 1e-6 ? 1 + 1e-6 : params.a;
  const { x, tx, T } = s;
  const hyp = hyp2f1(r + x, b + x, a + b + x - 1, t / (alpha + T + t));
  const first = (a + b + x - 1) / (a - 1);
  const second = 1 - ((alpha + T) / (alpha + T + t)) ** (r + x) * hyp;
  const denominator = 1 + (x > 0 ? (a / (b + x - 1)) * ((alpha + T) / (alpha + tx)) ** (r + x) : 0);
  return Math.max(0, (first * second) / denominator);
}

// ------------------------------------------------------------------ Gamma-Gamma

export function ggLogLikelihood(params: GammaGamma, x: number, m: number): number {
  const { p, q, v } = params;
  return lgamma(p * x + q) - lgamma(p * x) - lgamma(q) + q * Math.log(v) + (p * x - 1) * Math.log(m) + p * x * Math.log(x) - (p * x + q) * Math.log(v + x * m);
}

/** Fits p, q, γ on the repeat buyers' mean repeat values. */
export function fitGammaGamma(rows: { x: number; m: number }[]): GammaGamma {
  const meanM = rows.reduce((sum, row) => sum + row.m, 0) / rows.length;
  const toParams = (theta: number[]): GammaGamma => ({ p: Math.exp(theta[0]!), q: Math.exp(theta[1]!), v: Math.exp(theta[2]!) });
  const objective = (theta: number[]) => {
    if (theta.some((value) => Math.abs(value) > 30)) return Number.POSITIVE_INFINITY;
    const params = toParams(theta);
    let total = 0;
    for (const row of rows) total += ggLogLikelihood(params, row.x, row.m);
    return -total / rows.length;
  };
  let best = nelderMead(objective, [0, Math.log(3), Math.log(Math.max(1e-6, meanM * 2))], { step: 1, maxIterations: 3000 });
  best = nelderMead(objective, best.x, { step: 0.3, maxIterations: 3000 });
  return toParams(best.x);
}

/** E[value per purchase | x, m] (the population mean for someone with no repeat purchase yet). */
export function expectedValue(params: GammaGamma, x: number, m: number | null): number {
  const { p, q, v } = params;
  if (!x || m === null) return (p * v) / (q - 1);
  return (p * (v + x * m)) / (p * x + q - 1);
}

// ------------------------------------------------------------------ fitting with the holdout check

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 3) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

function fitAt(histories: History[], endDay: number): { params: ClvParams; summaries: Map<string, Summary> } | null {
  const summaries = new Map<string, Summary>();
  for (const history of histories) {
    const summary = summarise(history.purchases, endDay);
    if (summary && summary.T > 0) summaries.set(history.id, summary);
  }
  const all = [...summaries.values()];
  const repeat = all.filter((s) => s.x > 0 && s.m !== null && s.m > 0).map((s) => ({ x: s.x, m: s.m! }));
  if (all.length < MIN_CUSTOMERS || repeat.length < MIN_REPEAT_BUYERS) return null;
  const bgnbd = fitBgNbd(all);
  const gg = fitGammaGamma(repeat);
  if (![bgnbd.r, bgnbd.alpha, bgnbd.a, bgnbd.b, gg.p, gg.q, gg.v].every(Number.isFinite) || gg.q <= 1) return null;
  return { params: { bgnbd: { r: bgnbd.r, alpha: bgnbd.alpha, a: bgnbd.a, b: bgnbd.b }, gg, endDay }, summaries };
}

/**
 * Fits the model on all the data (the values people get) after checking it on a holdout: fitted
 * at the cut-off, compared with the purchases after it. Refuses with too little data.
 */
export function fitClv(histories: History[], endDay: number, leftOutOtherCurrency = 0): ClvFit {
  // A loop, not Math.min(...all purchases): spreading hundreds of thousands of values overflows the stack (review issue 4).
  let firstDay = endDay;
  for (const history of histories) for (const purchase of history.purchases) if (purchase.day < firstDay) firstDay = purchase.day;
  const all = histories.map((history) => summarise(history.purchases, endDay)).filter((s): s is Summary => s !== null);
  const counts = { customers: all.length, repeatBuyers: all.filter((s) => s.x > 0).length, historyDays: endDay - firstDay };
  if (counts.customers < MIN_CUSTOMERS) return { outcome: 'refused', refusal: { code: 'too_few_customers', have: counts.customers, need: MIN_CUSTOMERS }, counts };
  if (counts.repeatBuyers < MIN_REPEAT_BUYERS) return { outcome: 'refused', refusal: { code: 'too_few_repeat_buyers', have: counts.repeatBuyers, need: MIN_REPEAT_BUYERS }, counts };
  if (counts.historyDays < MIN_HISTORY_DAYS) return { outcome: 'refused', refusal: { code: 'too_little_history', have: counts.historyDays, need: MIN_HISTORY_DAYS }, counts };

  const cutoff = endDay - HOLDOUT_DAYS;
  const calibration = fitAt(histories, cutoff);
  if (!calibration) {
    const atCutoff = histories.map((history) => summarise(history.purchases, cutoff)).filter((s): s is Summary => s !== null);
    const repeatAtCutoff = atCutoff.filter((s) => s.x > 0).length;
    const refusal: Refusal =
      atCutoff.length < MIN_CUSTOMERS
        ? { code: 'too_few_customers', have: atCutoff.length, need: MIN_CUSTOMERS }
        : repeatAtCutoff < MIN_REPEAT_BUYERS
          ? { code: 'too_few_repeat_buyers', have: repeatAtCutoff, need: MIN_REPEAT_BUYERS }
          : { code: 'model_did_not_fit', have: 0, need: 0 };
    return { outcome: 'refused', refusal, counts };
  }
  const weeks = HOLDOUT_DAYS / 7;
  let predictedPurchases = 0;
  let actualPurchases = 0;
  let predictedSpend = 0;
  let actualSpend = 0;
  let absolute = 0;
  let baselineAbsolute = 0;
  for (const history of histories) {
    const s = calibration.summaries.get(history.id);
    if (!s) continue;
    const after = new Map<number, number>();
    for (const purchase of history.purchases) if (purchase.day > cutoff && purchase.day <= endDay) after.set(purchase.day, (after.get(purchase.day) ?? 0) + purchase.amount);
    const actual = after.size;
    const predicted = expectedPurchases(calibration.params.bgnbd, s, weeks);
    const baseline = s.T > 0 ? (s.x / s.T) * weeks : 0;
    predictedPurchases += predicted;
    actualPurchases += actual;
    predictedSpend += predicted * expectedValue(calibration.params.gg, s.x, s.m);
    actualSpend += [...after.values()].reduce((sum, value) => sum + value, 0);
    absolute += Math.abs(predicted - actual);
    baselineAbsolute += Math.abs(baseline - actual);
  }
  const n = calibration.summaries.size;
  const final = fitAt(histories, endDay);
  if (!final) return { outcome: 'refused', refusal: { code: 'model_did_not_fit', have: 0, need: 0 }, counts };
  const repeatRows = [...final.summaries.values()].filter((s) => s.x > 0 && s.m !== null);
  const correlation = pearson(
    repeatRows.map((s) => s.x),
    repeatRows.map((s) => s.m!),
  );
  return {
    outcome: 'fitted',
    params: final.params,
    metrics: {
      customers: final.summaries.size,
      repeatBuyers: repeatRows.length,
      leftOutOtherCurrency,
      frequencySpendCorrelation: correlation === null ? null : round(correlation, 2),
      holdout: {
        cutoff: dateOfDay(cutoff),
        days: HOLDOUT_DAYS,
        customers: n,
        predictedPurchases: round(predictedPurchases, 1),
        actualPurchases,
        purchasesErrorPct: actualPurchases ? round(((predictedPurchases - actualPurchases) / actualPurchases) * 100, 1) : null,
        mae: round(absolute / n, 3),
        baselineMae: round(baselineAbsolute / n, 3),
        predictedSpend: predictedSpend.toFixed(2),
        actualSpend: actualSpend.toFixed(2),
        spendErrorPct: actualSpend ? round(((predictedSpend - actualSpend) / actualSpend) * 100, 1) : null,
      },
    },
  };
}

export type ClvValue = { pAlive: number; purchases12m: number; valuePerPurchase: number; spend12m: number; inputs: { x: number; recencyWeeks: number; ageWeeks: number; avgValue: number | null } };

/** A customer's values with the fitted model (null without a purchase up to the end day). */
export function clvOf(params: ClvParams, purchases: Purchase[], endDay: number): ClvValue | null {
  const s = summarise(purchases, endDay);
  if (!s) return null;
  const purchases12m = expectedPurchases(params.bgnbd, s, HORIZON_WEEKS);
  const valuePerPurchase = expectedValue(params.gg, s.x, s.m);
  return {
    pAlive: pAlive(params.bgnbd, s),
    purchases12m,
    valuePerPurchase,
    spend12m: purchases12m * valuePerPurchase,
    inputs: { x: s.x, recencyWeeks: round(s.T - s.tx, 2), ageWeeks: round(s.T, 2), avgValue: s.m === null ? null : round(s.m, 2) },
  };
}

/** Bands by rank: top 20% "top", bottom 30% "low", the rest "middle" (ties share the higher band). */
export function bandsOf(values: { id: string; spend: number }[]): Map<string, 'top' | 'middle' | 'low'> {
  const sorted = [...values].sort((p, q) => q.spend - p.spend || p.id.localeCompare(q.id));
  const out = new Map<string, 'top' | 'middle' | 'low'>();
  const topCut = sorted[Math.max(0, Math.ceil(sorted.length * TOP_SHARE) - 1)]?.spend ?? 0;
  const lowCut = sorted[Math.max(0, sorted.length - Math.ceil(sorted.length * LOW_SHARE))]?.spend ?? 0;
  for (const row of sorted) out.set(row.id, row.spend >= topCut ? 'top' : row.spend > lowCut ? 'middle' : 'low');
  return out;
}

/** The typical customer (medians), the reference point of the explanations (M24-06). */
export function typicalSummary(summaries: Summary[]): Pick<Summary, 'x' | 'tx' | 'T' | 'm'> {
  const repeat = summaries.filter((s) => s.m !== null).map((s) => s.m!);
  return { x: median(summaries.map((s) => s.x)), tx: median(summaries.map((s) => s.tx)), T: median(summaries.map((s) => s.T)), m: repeat.length ? median(repeat) : null };
}
