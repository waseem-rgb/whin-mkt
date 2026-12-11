// M24-04: revenue forecast, the pure part (WD-276).
//  - Monthly revenue (purchases minus refunds, company currency) from the first month with any
//    revenue to the last complete month. Holt-Winters (additive, 12-month season) with 24 months
//    or more, Holt (level + trend) with 6 or more; fewer refuses.
//  - Smoothing weights by grid search on the one-step-ahead squared errors (deterministic).
//  - 80% range: ±1.2816 × the one-step error spread × √h, never below zero.
//  - Holdout: the last 3 months are forecast from the months before them and compared with what
//    happened (MAPE), next to the naive guess "same as the last month". Needs 9 months.
//  - Campaign forecast: audience × revenue per recipient (purchases within 30 days of the message)
//    of the company's past sends on the same channel; range from the 10th–90th percentile of past
//    sends; checked by forecasting each past send from the ones before it.
import { quantile, round } from './numeric.js';

export const MIN_MONTHS = 6;
export const SEASONAL_MONTHS = 24;
export const SEASON = 12;
export const HOLDOUT_MONTHS = 3;
export const HORIZON = 6;
export const Z80 = 1.2816;
export const MIN_SENDS = 3;

export type Method = 'holt_winters' | 'holt';
export type Fit = { method: Method; alpha: number; beta: number; gamma: number | null; sigma: number; level: number; trend: number; season: number[] | null; months: number };
export type Refusal = { code: string; have: number; need: number };

const ALPHAS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const BETAS = [0.01, 0.05, 0.1, 0.2, 0.3];
const GAMMAS = [0.05, 0.1, 0.2, 0.3, 0.5];

function run(series: number[], method: Method, alpha: number, beta: number, gamma: number) {
  const errors: number[] = [];
  if (method === 'holt') {
    let level = series[0]!;
    let trend = series.length > 1 ? series[1]! - series[0]! : 0;
    for (let t = 1; t < series.length; t += 1) {
      const forecast = level + trend;
      // The first step only sets the trend; it is not a fair forecast.
      if (t > 1) errors.push(series[t]! - forecast);
      const previous = level;
      level = alpha * series[t]! + (1 - alpha) * (level + trend);
      trend = beta * (level - previous) + (1 - beta) * trend;
    }
    return { level, trend, season: null as number[] | null, errors };
  }
  const first = series.slice(0, SEASON);
  const second = series.slice(SEASON, 2 * SEASON);
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  let level = mean(first);
  let trend = (mean(second) - mean(first)) / SEASON;
  const season = first.map((value) => value - level);
  for (let t = SEASON; t < series.length; t += 1) {
    const s = season[t - SEASON]!;
    const forecast = level + trend + s;
    errors.push(series[t]! - forecast);
    const previous = level;
    level = alpha * (series[t]! - s) + (1 - alpha) * (level + trend);
    trend = beta * (level - previous) + (1 - beta) * trend;
    season.push(gamma * (series[t]! - level) + (1 - gamma) * s);
  }
  return { level, trend, season: season.slice(-SEASON), errors };
}

/** Fits the method the number of months allows; null when there are fewer than MIN_MONTHS. */
export function fitSeries(series: number[]): Fit | null {
  if (series.length < MIN_MONTHS) return null;
  const method: Method = series.length >= SEASONAL_MONTHS ? 'holt_winters' : 'holt';
  let best: { sse: number; alpha: number; beta: number; gamma: number; result: ReturnType<typeof run> } | null = null;
  for (const alpha of ALPHAS)
    for (const beta of BETAS)
      for (const gamma of method === 'holt_winters' ? GAMMAS : [0]) {
        const result = run(series, method, alpha, beta, gamma);
        const sse = result.errors.reduce((sum, error) => sum + error * error, 0);
        if (!best || sse < best.sse - 1e-9) best = { sse, alpha, beta, gamma, result };
      }
  const { result } = best!;
  const sigma = result.errors.length > 1 ? Math.sqrt(result.errors.reduce((sum, error) => sum + error * error, 0) / (result.errors.length - 1)) : 0;
  return { method, alpha: best!.alpha, beta: best!.beta, gamma: method === 'holt_winters' ? best!.gamma : null, sigma, level: result.level, trend: result.trend, season: result.season, months: series.length };
}

/** The forecast h months after the last month (h ≥ 1), with its 80% range. */
export function forecastAt(fit: Fit, h: number): { value: number; low: number; high: number } {
  const seasonal = fit.season ? fit.season[(h - 1) % SEASON]! : 0;
  const value = Math.max(0, fit.level + h * fit.trend + seasonal);
  const spread = Z80 * fit.sigma * Math.sqrt(h);
  return { value, low: Math.max(0, value - spread), high: value + spread };
}

export type Holdout = { months: number; rows: { index: number; actual: number; forecast: number; naive: number }[]; mape: number | null; naiveMape: number | null } | null;

/** The last HOLDOUT_MONTHS forecast from the months before them, against the naive guess. */
export function holdoutOf(series: number[]): Holdout {
  if (series.length < MIN_MONTHS + HOLDOUT_MONTHS) return null;
  const train = series.slice(0, -HOLDOUT_MONTHS);
  const fit = fitSeries(train)!;
  const naive = train[train.length - 1]!;
  const rows = series.slice(-HOLDOUT_MONTHS).map((actual, offset) => ({ index: train.length + offset, actual, forecast: forecastAt(fit, offset + 1).value, naive }));
  const judged = rows.filter((row) => row.actual > 0);
  const mape = (pick: (row: (typeof rows)[number]) => number) => (judged.length ? round((judged.reduce((sum, row) => sum + Math.abs(pick(row) - row.actual) / row.actual, 0) / judged.length) * 100, 1) : null);
  return { months: HOLDOUT_MONTHS, rows, mape: mape((row) => row.forecast), naiveMape: mape((row) => row.naive) };
}

/** Sums forecasts h = from..to with a combined 80% range (errors treated as independent). */
export function forecastSum(fit: Fit, hs: number[], fractionOfFirst = 1): { value: number; low: number; high: number } {
  let value = 0;
  let variance = 0;
  hs.forEach((h, index) => {
    const share = index === 0 ? fractionOfFirst : 1;
    const one = forecastAt(fit, h);
    value += one.value * share;
    variance += (share * fit.sigma) ** 2 * h;
  });
  const spread = Z80 * Math.sqrt(variance);
  return { value, low: Math.max(0, value - spread), high: value + spread };
}

export type SendHistory = { at: number; recipients: number; revenue: number };
export type CampaignForecast =
  | { outcome: 'fitted'; sends: number; recipients: number; perRecipient: number; low: number; high: number; check: { judged: number; mape: number | null } }
  | { outcome: 'refused'; refusal: Refusal };

/**
 * Revenue per recipient of the channel's past sends (total revenue / total recipients), with the
 * 10th–90th percentile of the sends as its range; each send from the fourth on is forecast from
 * the ones before it to check the method.
 */
export function campaignRate(sends: SendHistory[]): CampaignForecast {
  const usable = sends.filter((send) => send.recipients > 0).sort((a, b) => a.at - b.at);
  if (usable.length < MIN_SENDS) return { outcome: 'refused', refusal: { code: 'too_few_past_sends', have: usable.length, need: MIN_SENDS } };
  const recipients = usable.reduce((sum, send) => sum + send.recipients, 0);
  const revenue = usable.reduce((sum, send) => sum + send.revenue, 0);
  const rates = usable.map((send) => send.revenue / send.recipients).sort((a, b) => a - b);
  const errors: number[] = [];
  for (let index = MIN_SENDS; index < usable.length; index += 1) {
    const before = usable.slice(0, index);
    const rate = before.reduce((sum, send) => sum + send.revenue, 0) / before.reduce((sum, send) => sum + send.recipients, 0);
    const send = usable[index]!;
    if (send.revenue > 0) errors.push(Math.abs(rate * send.recipients - send.revenue) / send.revenue);
  }
  return {
    outcome: 'fitted',
    sends: usable.length,
    recipients,
    perRecipient: revenue / recipients,
    low: quantile(rates, 0.1),
    high: quantile(rates, 0.9),
    check: { judged: errors.length, mape: errors.length ? round((errors.reduce((sum, error) => sum + error, 0) / errors.length) * 100, 1) : null },
  };
}
