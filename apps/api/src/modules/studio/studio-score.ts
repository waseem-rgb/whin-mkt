// M23-09: the predicted performance score, fitted in-house. A message becomes a few features of its
// text only (length, a question, numbers, personalisation, urgency words, emoji, links, a call to
// action, its language); ridge regression of the click rate on them is fitted per channel on the
// company's own past sends to 50+ people. Honest holdout: the newest 20% are predicted by a model
// fitted on the older 80% and compared with a naive guess (the average click rate). Pure.

export const FEATURES = ['length', 'question', 'numbers', 'personal', 'urgency', 'emoji', 'links', 'cta', 'arabic', 'hindi'] as const;
export type Feature = (typeof FEATURES)[number];
export const MIN_SENDS = 30;
export const MIN_HOLDOUT = 6;
export const LAMBDA = 1;
/** The 80% range: ±1.2816 standard deviations of the residuals. */
const Z80 = 1.2816;

const URGENCY = /\b(today|now|hurry|last chance|ends|ending|only|limited|tonight|final)\b|आज|अभी|जल्दी|आख़िरी|आखिरी|اليوم|الآن|آخر فرصة|لفترة محدودة/iu;
const CTA = /\b(shop|buy|order|book|see|discover|get|call|reply|visit|claim|join|try|download)\b|खरीदें|देखें|ऑर्डर|बुक|اشترِ|اشتر|تسوق|اطلب|احجز|اكتشف/iu;
const EMOJI = /\p{Extended_Pictographic}/gu;
const LINK = /https?:\/\/\S+|\{\{[a-z_]*(link|url)[a-z_]*(\|[^}]*)?\}\}/gi;

/** The features of a message (text only: nothing personal is used). */
export function featuresOf(text: string, language: string): Record<Feature, number> {
  const plain = text.replace(/\{\{[^}]*\}\}/g, (match) => (/link|url/i.test(match) ? match : ' '));
  return {
    length: Math.min(2000, text.length) / 100,
    question: /[?؟]/.test(text) ? 1 : 0,
    numbers: /\d/.test(plain) ? 1 : 0,
    personal: /\{\{\s*first_name/.test(text) ? 1 : 0,
    urgency: URGENCY.test(text) ? 1 : 0,
    emoji: Math.min(5, (text.match(EMOJI) ?? []).length),
    links: Math.min(5, (text.match(LINK) ?? []).length),
    cta: CTA.test(text) ? 1 : 0,
    arabic: language === 'ar' ? 1 : 0,
    hindi: language === 'hi' ? 1 : 0,
  };
}

export type Sample = { features: Record<Feature, number>; rate: number; sentAt: number };
export type Model = { means: number[]; stds: number[]; beta: number[]; intercept: number; sigma: number; n: number };

/** Solves A x = b (Gaussian elimination with partial pivoting). */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const p = m[col]![col]!;
    if (Math.abs(p) < 1e-12) continue;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = m[row]![col]! / p;
      for (let k = col; k <= n; k++) m[row]![k]! -= f * m[col]![k]!;
    }
  }
  return m.map((row, i) => (Math.abs(row[i]!) < 1e-12 ? 0 : row[n]! / row[i]!));
}

const vector = (features: Record<Feature, number>) => FEATURES.map((name) => features[name]);

/** Ridge regression on standardised features (the intercept is not penalised). */
export function fit(samples: Sample[], lambda = LAMBDA): Model {
  const x = samples.map((sample) => vector(sample.features));
  const y = samples.map((sample) => sample.rate);
  const n = samples.length;
  const k = FEATURES.length;
  const means = FEATURES.map((_, j) => x.reduce((sum, row) => sum + row[j]!, 0) / n);
  const stds = FEATURES.map((_, j) => Math.sqrt(x.reduce((sum, row) => sum + (row[j]! - means[j]!) ** 2, 0) / n) || 1);
  const z = x.map((row) => row.map((value, j) => (value - means[j]!) / stds[j]!));
  const yMean = y.reduce((sum, value) => sum + value, 0) / n;
  const a = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => z.reduce((sum, row) => sum + row[i]! * row[j]!, 0) + (i === j ? lambda : 0)));
  const b = Array.from({ length: k }, (_, i) => z.reduce((sum, row, r) => sum + row[i]! * (y[r]! - yMean), 0));
  const beta = solve(a, b);
  const residuals = z.map((row, r) => y[r]! - (yMean + row.reduce((sum, value, j) => sum + value * beta[j]!, 0)));
  const sigma = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / Math.max(1, n - 1));
  return { means, stds, beta, intercept: yMean, sigma, n };
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** The predicted click rate, its 80% range and what each feature added (in rate points). */
export function predict(model: Model, features: Record<Feature, number>) {
  const z = vector(features).map((value, j) => (value - model.means[j]!) / model.stds[j]!);
  const parts = FEATURES.map((name, j) => ({ feature: name, effect: z[j]! * model.beta[j]! }));
  const rate = clamp(model.intercept + parts.reduce((sum, part) => sum + part.effect, 0));
  return { rate, low: clamp(rate - Z80 * model.sigma), high: clamp(rate + Z80 * model.sigma), parts };
}

const mae = (pairs: [number, number][]) => pairs.reduce((sum, [a, b]) => sum + Math.abs(a - b), 0) / Math.max(1, pairs.length);

export type Fitted = { ok: true; model: Model; holdout: number; maeModel: number; maeNaive: number; beatsNaive: boolean } | { ok: false; reason: 'too_few_sends' | 'too_few_holdout'; have: number; need: number };

/** The honest check and the final model: newest 20% held out, fitted on the older 80%. */
export function trainChannel(samples: Sample[]): Fitted {
  if (samples.length < MIN_SENDS) return { ok: false, reason: 'too_few_sends', have: samples.length, need: MIN_SENDS };
  const sorted = [...samples].sort((a, b) => a.sentAt - b.sentAt);
  const holdoutSize = Math.ceil(sorted.length * 0.2);
  if (holdoutSize < MIN_HOLDOUT) return { ok: false, reason: 'too_few_holdout', have: holdoutSize, need: MIN_HOLDOUT };
  const train = sorted.slice(0, sorted.length - holdoutSize);
  const test = sorted.slice(sorted.length - holdoutSize);
  const older = fit(train);
  const naive = train.reduce((sum, sample) => sum + sample.rate, 0) / train.length;
  const maeModel = mae(test.map((sample) => [predict(older, sample.features).rate, sample.rate]));
  const maeNaive = mae(test.map((sample) => [naive, sample.rate]));
  return { ok: true, model: fit(sorted), holdout: holdoutSize, maeModel, maeNaive, beatsNaive: maeModel < maeNaive };
}

/** Where a rate falls among the company's past sends (0–100). */
export function percentile(rate: number, rates: number[]): number {
  if (!rates.length) return 0;
  return Math.round((rates.filter((value) => value <= rate).length / rates.length) * 100);
}
