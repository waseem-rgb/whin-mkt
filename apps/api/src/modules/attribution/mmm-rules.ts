// M28-02: marketing mix modelling, with no database (unit-tested in mmm-rules.test.ts). WD-401.
// Weekly revenue = baseline + trend + Σ effect_c × saturation(adstock(spend_c)) + noise, where
//  - adstock carries a share `decay` of last week's spend into this week (geometric);
//  - saturation is a Hill curve a / (a + half): half of the most a channel can add is reached at
//    `half` (adstocked spend per week); diminishing returns above it;
//  - the effects are found by Bayesian linear regression (normal prior on standardised inputs,
//    noise from the residuals), media effects truncated at zero (spend never removes revenue);
//  - each channel's decay and half-saturation come from a grid (decay 0–0.8, half 0.5×/1×/2× its
//    mean adstocked spend), chosen channel by channel for the best fit (two sweeps);
//  - posterior samples (seeded) give every interval: contribution, ROI, response curves (90%).
// Same data and seed → same answer.
import { random } from '../predictive/simulate.js';
import { quantile } from '../predictive/numeric.js';

export const MIN_WEEKS = 26;
export const MAX_WEEKS = 104;
export const HOLDOUT_WEEKS = 8;
export const SAMPLES = 1000;
/** Posterior samples kept with a run for the budget simulator (M28-08). */
export const KEPT_SAMPLES = 200;
export const DECAYS = [0, 0.2, 0.4, 0.6, 0.8] as const;
export const HALF_FACTORS = [0.5, 1, 2] as const;
const PRIOR_SD = 2;

export type Series = { weeks: string[]; channels: { key: string; spend: number[] }[]; revenue: number[] };
export type Missing = { what: 'weeks' | 'varying_channel'; have: number; need: number };

export type ChannelFit = {
  key: string;
  decay: number;
  half: number;
  spend: number;
  contribution: { mean: number; low: number; high: number };
  roi: { mean: number; low: number; high: number } | null;
  share: number;
  /** Weekly spend seen: average and highest (the simulator says when a budget is outside it). */
  weeklyMean: number;
  weeklyMax: number;
  curve: { spend: number; mean: number; low: number; high: number }[];
};

export type MmmResult = {
  weeks: number;
  from: string;
  to: string;
  revenue: number;
  baseline: { mean: number; low: number; high: number };
  channels: ChannelFit[];
  fit: { r2: number; holdoutMape: number | null };
  /** Per kept sample: the effect of each channel (revenue per week at full saturation), same order as `channels`. */
  samples: number[][];
  actual: number[];
  fitted: number[];
};

/** Geometric adstock: this week's spend plus `decay` of last week's adstock. */
export function adstock(spend: readonly number[], decay: number): number[] {
  const out: number[] = [];
  let carry = 0;
  for (const value of spend) {
    carry = value + decay * carry;
    out.push(carry);
  }
  return out;
}

/** Hill saturation with shape 1: 0 at 0, 0.5 at `half`, towards 1 beyond. */
export function saturate(value: number, half: number): number {
  return value <= 0 || half <= 0 ? 0 : value / (value + half);
}

/** The weekly revenue a channel adds at a steady weekly spend (adstock settled), per unit of effect. */
export function steadyResponse(weeklySpend: number, decay: number, half: number): number {
  return saturate(weeklySpend / (1 - decay), half);
}

const mean = (values: readonly number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const sd = (values: readonly number[]) => {
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
};

/** Whether the series is enough to fit (WD-401). */
export function missingFor(series: Series): Missing[] {
  const missing: Missing[] = [];
  const weeksWithRevenue = series.revenue.filter((value) => value > 0).length;
  if (weeksWithRevenue < MIN_WEEKS) missing.push({ what: 'weeks', have: weeksWithRevenue, need: MIN_WEEKS });
  const varying = series.channels.filter((channel) => sd(channel.spend) > 0 && channel.spend.filter((v) => v > 0).length >= 4).length;
  if (varying < 1) missing.push({ what: 'varying_channel', have: varying, need: 1 });
  return missing;
}

// ------------------------------------------------------------------ small linear algebra

function cholesky(a: number[][]): number[][] {
  const n = a.length;
  const l = a.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i]![j]!;
      for (let k = 0; k < j; k++) sum -= l[i]![k]! * l[j]![k]!;
      if (i === j) l[i]![i] = Math.sqrt(Math.max(sum, 1e-12));
      else l[i]![j] = sum / l[j]![j]!;
    }
  }
  return l;
}

/** Solves A x = b for a symmetric positive-definite A (through its Cholesky factor). */
function solve(l: number[][], b: number[]): number[] {
  const n = b.length;
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i]!;
    for (let k = 0; k < i; k++) sum -= l[i]![k]! * y[k]!;
    y[i] = sum / l[i]![i]!;
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i]!;
    for (let k = i + 1; k < n; k++) sum -= l[k]![i]! * x[k]!;
    x[i] = sum / l[i]![i]!;
  }
  return x;
}

/** The inverse of a symmetric positive-definite matrix. */
function inverse(a: number[][]): number[][] {
  const l = cholesky(a);
  const n = a.length;
  const columns = Array.from({ length: n }, (_, j) => solve(l, Array.from({ length: n }, (_, i) => (i === j ? 1 : 0))));
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => columns[j]![i]!));
}

function normal(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

// ------------------------------------------------------------------ the regression

type Design = { columns: number[][]; scales: number[]; centres: number[] };

/** Inputs: trend, then each channel's saturated adstock; standardised (centre, scale) for the prior. */
function design(series: Series, params: { decay: number; half: number }[], length: number): Design {
  const n = length;
  const raw: number[][] = [Array.from({ length: n }, (_, t) => (n > 1 ? t / (n - 1) : 0))];
  series.channels.forEach((channel, c) => {
    const stock = adstock(channel.spend, params[c]!.decay).slice(0, n);
    raw.push(stock.map((value) => saturate(value, params[c]!.half)));
  });
  const centres = raw.map((column) => mean(column));
  const scales = raw.map((column) => sd(column) || 1);
  return { columns: raw.map((column, j) => column.map((v) => (v - centres[j]!) / scales[j]!)), scales, centres };
}

type Posterior = { mu: number[]; cov: number[][]; sigma: number; yMean: number; yScale: number; design: Design };

function posterior(series: Series, params: { decay: number; half: number }[], length: number): Posterior {
  const d = design(series, params, length);
  const y = series.revenue.slice(0, length);
  const yMean = mean(y);
  const yScale = sd(y) || 1;
  const ys = y.map((v) => (v - yMean) / yScale);
  const p = d.columns.length;
  const xtx = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => d.columns[i]!.reduce((sum, v, t) => sum + v * d.columns[j]![t]!, 0)));
  const xty = d.columns.map((column) => column.reduce((sum, v, t) => sum + v * ys[t]!, 0));
  // Empirical Bayes: the noise from a first fit with unit noise, then the posterior with it.
  let sigma2 = 1;
  let mu: number[] = [];
  let cov: number[][] = [];
  for (let round = 0; round < 3; round++) {
    const precision = xtx.map((row, i) => row.map((v, j) => v / sigma2 + (i === j ? 1 / PRIOR_SD ** 2 : 0)));
    cov = inverse(precision);
    mu = cov.map((row) => row.reduce((sum, v, j) => sum + v * (xty[j]! / sigma2), 0));
    const residuals = ys.map((v, t) => v - mu.reduce((sum, b, j) => sum + b * d.columns[j]![t]!, 0));
    sigma2 = Math.max(1e-6, mean(residuals.map((r) => r * r)) * (length / Math.max(1, length - p - 1)));
  }
  return { mu, cov, sigma: Math.sqrt(sigma2), yMean, yScale, design: d };
}

/** Effect of input j in revenue per unit of the (unstandardised) input. */
const effectOf = (post: Posterior, j: number, beta: number) => (beta * post.yScale) / post.design.scales[j]!;

function predict(post: Posterior, series: Series, params: { decay: number; half: number }[], betas: number[], length: number): number[] {
  const n = length;
  const trend = Array.from({ length: n }, (_, t) => (n > 1 ? t / (n - 1) : 0));
  const inputs: number[][] = [trend];
  series.channels.forEach((channel, c) => inputs.push(adstock(channel.spend, params[c]!.decay).slice(0, n).map((v) => saturate(v, params[c]!.half))));
  return Array.from({ length: n }, (_, t) => post.yMean + inputs.reduce((sum, column, j) => sum + effectOf(post, j, betas[j]!) * (column[t]! - post.design.centres[j]!), 0));
}

function rss(series: Series, params: { decay: number; half: number }[]): number {
  const n = series.revenue.length;
  const post = posterior(series, params, n);
  const fitted = predict(post, series, params, post.mu.map((b, j) => (j > 0 ? Math.max(0, b) : b)), n);
  return series.revenue.reduce((sum, v, t) => sum + (v - fitted[t]!) ** 2, 0);
}

/** Picks each channel's decay and half-saturation from the grid (two sweeps, best fit). */
export function chooseParams(series: Series): { decay: number; half: number }[] {
  const halfBase = (channel: { spend: number[] }, decay: number) => {
    const stock = adstock(channel.spend, decay).filter((v) => v > 0);
    return mean(stock) || 1;
  };
  const params = series.channels.map((channel) => ({ decay: 0.4, half: halfBase(channel, 0.4) }));
  for (let sweep = 0; sweep < 2; sweep++) {
    series.channels.forEach((channel, c) => {
      let best = { value: Infinity, decay: params[c]!.decay, half: params[c]!.half };
      for (const decay of DECAYS) {
        for (const factor of HALF_FACTORS) {
          const half = halfBase(channel, decay) * factor;
          const trial = params.map((p, i) => (i === c ? { decay, half } : p));
          const value = rss(series, trial);
          if (value < best.value - 1e-9) best = { value, decay, half };
        }
      }
      params[c] = { decay: best.decay, half: best.half };
    });
  }
  return params;
}

const interval = (values: number[]) => ({ mean: mean(values), low: quantile(values, 0.05), high: quantile(values, 0.95) });

/** Fits the model and gives every figure with its 90% interval. Assumes `missingFor(series)` is empty. */
export function fitMmm(series: Series, seed = 2028): MmmResult {
  const n = series.revenue.length;
  const params = chooseParams(series);
  const post = posterior(series, params, n);
  const p = post.mu.length;
  const l = cholesky(post.cov);
  const rand = random(seed);
  const draws: number[][] = [];
  for (let s = 0; s < SAMPLES; s++) {
    const z = Array.from({ length: p }, () => normal(rand));
    const beta = post.mu.map((m, i) => m + l[i]!.reduce((sum, v, k) => sum + v * (k <= i ? z[k]! : 0), 0));
    draws.push(beta.map((b, j) => (j > 0 ? Math.max(0, b) : b)));
  }
  const inputs = series.channels.map((channel, c) => adstock(channel.spend, params[c]!.decay).map((v) => saturate(v, params[c]!.half)));
  // A channel's contribution: what it adds above zero spend (effect × its saturated adstock, summed).
  const channelDraws = series.channels.map((_, c) => draws.map((beta) => effectOf(post, c + 1, beta[c + 1]!) * inputs[c]!.reduce((a, b) => a + b, 0)));
  const total = series.revenue.reduce((a, b) => a + b, 0);
  const baselineDraws = draws.map((_, s) => total - series.channels.reduce((sum, __, c) => sum + channelDraws[c]![s]!, 0));
  const fitted = predict(post, series, params, post.mu.map((b, j) => (j > 0 ? Math.max(0, b) : b)), n);
  const yMean = mean(series.revenue);
  const ssTot = series.revenue.reduce((sum, v) => sum + (v - yMean) ** 2, 0);
  const ssRes = series.revenue.reduce((sum, v, t) => sum + (v - fitted[t]!) ** 2, 0);
  // Holdout: fit on all but the last 8 weeks with the same carry-over and saturation, predict them.
  let holdoutMape: number | null = null;
  if (n - HOLDOUT_WEEKS >= MIN_WEEKS - HOLDOUT_WEEKS && n > HOLDOUT_WEEKS + 4) {
    const early = posterior(series, params, n - HOLDOUT_WEEKS);
    const ahead = predictWith(early, series, params, n);
    const errors = series.revenue.slice(n - HOLDOUT_WEEKS).map((v, i) => (v > 0 ? Math.abs(v - ahead[n - HOLDOUT_WEEKS + i]!) / v : null)).filter((v): v is number => v !== null);
    holdoutMape = errors.length ? mean(errors) : null;
  }
  const channels: ChannelFit[] = series.channels.map((channel, c) => {
    const spend = channel.spend.reduce((a, b) => a + b, 0);
    const contribution = interval(channelDraws[c]!);
    const effects = draws.map((beta) => effectOf(post, c + 1, beta[c + 1]!));
    const weeklyMax = Math.max(0, ...channel.spend);
    const weeklyMean = mean(channel.spend);
    const top = Math.max(weeklyMax, 1) * 1.5;
    const curve = Array.from({ length: 11 }, (_, i) => {
      const weekly = (top * i) / 10;
      const response = steadyResponse(weekly, params[c]!.decay, params[c]!.half);
      return { spend: weekly, ...interval(effects.map((effect) => effect * response)) };
    });
    return {
      key: channel.key,
      decay: params[c]!.decay,
      half: params[c]!.half,
      spend,
      contribution,
      roi: spend > 0 ? interval(channelDraws[c]!.map((value) => value / spend)) : null,
      share: total > 0 ? contribution.mean / total : 0,
      weeklyMean,
      weeklyMax,
      curve,
    };
  });
  const step = Math.max(1, Math.floor(SAMPLES / KEPT_SAMPLES));
  return {
    weeks: n,
    from: series.weeks[0]!,
    to: series.weeks[n - 1]!,
    revenue: total,
    baseline: interval(baselineDraws),
    channels,
    fit: { r2: ssTot > 0 ? 1 - ssRes / ssTot : 0, holdoutMape },
    samples: draws.filter((_, s) => s % step === 0).slice(0, KEPT_SAMPLES).map((beta) => series.channels.map((__, c) => effectOf(post, c + 1, beta[c + 1]!))),
    actual: series.revenue,
    fitted,
  };
}

/** Predictions for the first `length` weeks from a posterior fitted on fewer (the trend continues). */
function predictWith(post: Posterior, series: Series, params: { decay: number; half: number }[], length: number): number[] {
  const fittedOn = post.design.columns[0]!.length;
  const betas = post.mu.map((b, j) => (j > 0 ? Math.max(0, b) : b));
  const inputs: number[][] = [Array.from({ length }, (_, t) => (fittedOn > 1 ? t / (fittedOn - 1) : 0))];
  series.channels.forEach((channel, c) => inputs.push(adstock(channel.spend, params[c]!.decay).slice(0, length).map((v) => saturate(v, params[c]!.half))));
  return Array.from({ length }, (_, t) => post.yMean + inputs.reduce((sum, column, j) => sum + effectOf(post, j, betas[j]!) * (column[t]! - post.design.centres[j]!), 0));
}

/** Weekly revenue a budget is expected to add (each channel's steady response), with its 90% interval (M28-08). */
export function simulate(model: Pick<MmmResult, 'channels' | 'samples'>, budget: Record<string, number>) {
  const totals = model.samples.map((effects) => model.channels.reduce((sum, channel, c) => sum + effects[c]! * steadyResponse(budget[channel.key] ?? 0, channel.decay, channel.half), 0));
  const perChannel = model.channels.map((channel, c) => ({ key: channel.key, ...interval(model.samples.map((effects) => effects[c]! * steadyResponse(budget[channel.key] ?? 0, channel.decay, channel.half))) }));
  return { total: interval(totals), perChannel };
}

/**
 * M28 review fix (WD-402): a plan against a reference (the current split), draw by draw, so the
 * uncertainty they share cancels: the change in expected media revenue per week (90% interval) and
 * the plan's return per 1 spent (media revenue ÷ weekly budget; null when the budget is 0).
 */
export function compare(model: Pick<MmmResult, 'channels' | 'samples'>, budget: Record<string, number>, reference: Record<string, number>) {
  const totalOf = (effects: number[], plan: Record<string, number>) => model.channels.reduce((sum, channel, c) => sum + effects[c]! * steadyResponse(plan[channel.key] ?? 0, channel.decay, channel.half), 0);
  const spend = model.channels.reduce((sum, channel) => sum + (budget[channel.key] ?? 0), 0);
  const plan = model.samples.map((effects) => totalOf(effects, budget));
  return {
    change: interval(model.samples.map((effects, s) => plan[s]! - totalOf(effects, reference))),
    roi: spend > 0 ? interval(plan.map((value) => value / spend)) : null,
  };
}

/**
 * The split of `total` per week that the model expects to add the most (greedy marginal returns in
 * 1% steps of the total), each channel kept within 0..1.5× the most it has spent in a week (WD-402).
 */
export function bestSplit(model: Pick<MmmResult, 'channels' | 'samples'>, total: number): Record<string, number> {
  const effect = model.channels.map((_, c) => mean(model.samples.map((effects) => effects[c]!)));
  const caps = model.channels.map((channel) => Math.max(channel.weeklyMax, 1) * 1.5);
  const split = model.channels.map(() => 0);
  const step = total / 100;
  if (step <= 0) return Object.fromEntries(model.channels.map((channel) => [channel.key, 0]));
  const gain = (c: number, value: number) => effect[c]! * steadyResponse(value, model.channels[c]!.decay, model.channels[c]!.half);
  let left = total;
  while (left > step / 2) {
    let best = -1;
    let bestGain = 0;
    for (let c = 0; c < split.length; c++) {
      if (split[c]! + step > caps[c]! + 1e-9) continue;
      const g = gain(c, split[c]! + step) - gain(c, split[c]!);
      if (g > bestGain + 1e-12) {
        bestGain = g;
        best = c;
      }
    }
    if (best < 0) break;
    split[best] = split[best]! + step;
    left -= step;
  }
  return Object.fromEntries(model.channels.map((channel, c) => [channel.key, Math.round(split[c]! * 100) / 100]));
}

/**
 * Practice data (WD-401): 104 weeks of three channels with known true carry-over, saturation and
 * effects, and revenue made from them plus a baseline, a trend and noise; returns the true ROIs too.
 */
export function practiceSeries(endMonday: string, seed = 7): { series: Series; truth: Record<string, { roi: number; decay: number }> } {
  const rand = random(seed);
  const n = MAX_WEEKS;
  const weeks = Array.from({ length: n }, (_, i) => new Date(new Date(`${endMonday}T00:00:00Z`).getTime() - (n - 1 - i) * 7 * 86_400_000).toISOString().slice(0, 10));
  const truth = [
    { key: 'email', base: 20_000, swing: 15_000, decay: 0.2, half: 30_000, effect: 160_000 },
    { key: 'paid_search', base: 60_000, swing: 50_000, decay: 0.4, half: 90_000, effect: 260_000 },
    { key: 'paid_social', base: 45_000, swing: 40_000, decay: 0.6, half: 150_000, effect: 140_000 },
  ];
  const channels = truth.map((item) => ({
    key: item.key,
    spend: Array.from({ length: n }, (_, t) => Math.max(0, Math.round(item.base + item.swing * Math.sin(t / (4 + item.decay * 6)) + (rand() - 0.5) * item.swing))),
  }));
  const contributions = truth.map((item, c) => adstock(channels[c]!.spend, item.decay).map((v) => item.effect * saturate(v, item.half)));
  const revenue = Array.from({ length: n }, (_, t) => Math.max(0, Math.round(400_000 + 1_000 * t + contributions.reduce((sum, column) => sum + column[t]!, 0) + normal(rand) * 15_000)));
  const roi = Object.fromEntries(
    truth.map((item, c) => [item.key, { roi: contributions[c]!.reduce((a, b) => a + b, 0) / channels[c]!.spend.reduce((a, b) => a + b, 0), decay: item.decay }]),
  );
  return { series: { weeks, channels, revenue }, truth: roi };
}
