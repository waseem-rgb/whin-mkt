// M17-03: predictive lead and churn scores, the pure part (WD-221, WD-222).
//  - Features are BEHAVIOUR ONLY (what the person did with the company): engagement counts and
//    how recent things were. Never a protected or sensitive attribute or a stand-in for one: no
//    name, gender, age, birthday, religion, nationality, language, country, city, address,
//    tags, custom fields or free text.
//  - The model is a logistic regression per company and kind, trained on the company's own
//    outcomes (conversion: won vs lost leads; churn: customers who did / did not buy again within
//    90 days), with standardised features and a small L2 penalty, by plain gradient descent (the
//    same data always gives the same model). With too few outcomes the STARTER model (fixed,
//    documented weights) is used and shown as such.
//  - Every score comes with its top reasons: the features that moved it most (weight × the
//    person's standardised value), in plain words on the screen.
//  - Drift: the population stability index (PSI) of each feature between the training data and the
//    people scored now, over the training data's quintiles.

export const SCORE_KINDS = ['conversion', 'churn'] as const;
export type ScoreKind = (typeof SCORE_KINDS)[number];

export const FEATURES = ['recencyDays', 'emailOpens90', 'clicks90', 'visits30', 'forms90', 'replies90', 'purchases365', 'daysSincePurchase', 'eventsAttended365', 'detractor', 'promoter'] as const;
export type Feature = (typeof FEATURES)[number];
export type FeatureValues = Record<Feature, number>;

/** Which features each kind uses (purchases are what churn is about; a lead's own purchase would leak the answer). */
export const FEATURES_OF: Record<ScoreKind, readonly Feature[]> = {
  conversion: ['recencyDays', 'emailOpens90', 'clicks90', 'visits30', 'forms90', 'replies90', 'eventsAttended365', 'detractor', 'promoter'],
  churn: ['recencyDays', 'emailOpens90', 'clicks90', 'visits30', 'replies90', 'purchases365', 'daysSincePurchase', 'eventsAttended365', 'detractor', 'promoter'],
};

/** Counts go in as log(1 + n); day counts are capped. */
export const CAPS: Partial<Record<Feature, number>> = { recencyDays: 365, daysSincePurchase: 730 };
const COUNT_FEATURES: readonly Feature[] = ['emailOpens90', 'clicks90', 'visits30', 'forms90', 'replies90', 'purchases365', 'eventsAttended365'];

export function transform(feature: Feature, value: number): number {
  const capped = CAPS[feature] !== undefined ? Math.min(Math.max(value, 0), CAPS[feature]!) : Math.max(value, 0);
  return COUNT_FEATURES.includes(feature) ? Math.log1p(capped) : feature === 'recencyDays' || feature === 'daysSincePurchase' ? capped / 30 : capped;
}

export type ModelParams = {
  features: Feature[];
  intercept: number;
  weights: Record<string, number>;
  means: Record<string, number>;
  stds: Record<string, number>;
  /** Quintile edges of each (transformed) feature in the training data, and each bin's share. */
  bins: Record<string, number[]>;
  shares: Record<string, number[]>;
};
export type ModelMetrics = { examples: number; positives: number; negatives: number; auc: string | null; aucOn: 'holdout' | 'training' | null; baseRate: string | null };

/** Fewest outcomes of each class to train; below this the starter model is used. */
export const MIN_CLASS_EXAMPLES = 8;
export const MIN_EXAMPLES = 30;
export const RETRAIN_DAYS = 30;
export const DRIFT_MODERATE = 0.1;
export const DRIFT_HIGH = 0.25;
export const BAND_HIGH = 60;
export const BAND_MEDIUM = 30;

/**
 * The starter weights (per standardised feature, in the units of `transform`), used until a
 * company has enough outcomes. Product policy, plain and explainable: recent engagement raises the
 * chance of buying and lowers the risk of leaving; a long gap since the last purchase raises it.
 */
const STARTER: Record<ScoreKind, { intercept: number; weights: Partial<Record<Feature, number>>; means: Partial<Record<Feature, number>>; stds: Partial<Record<Feature, number>> }> = {
  conversion: {
    intercept: -1.0,
    weights: { recencyDays: -0.6, emailOpens90: 0.4, clicks90: 0.6, visits30: 0.5, forms90: 0.7, replies90: 0.6, eventsAttended365: 0.4, detractor: -0.5, promoter: 0.3 },
    means: { recencyDays: 2, emailOpens90: 0.7, clicks90: 0.3, visits30: 0.5, forms90: 0.3, replies90: 0.2, eventsAttended365: 0.1, detractor: 0.05, promoter: 0.1 },
    stds: { recencyDays: 2, emailOpens90: 0.8, clicks90: 0.5, visits30: 0.7, forms90: 0.5, replies90: 0.5, eventsAttended365: 0.3, detractor: 0.2, promoter: 0.3 },
  },
  churn: {
    intercept: -0.4,
    weights: { recencyDays: 0.6, emailOpens90: -0.3, clicks90: -0.4, visits30: -0.4, replies90: -0.3, purchases365: -0.7, daysSincePurchase: 0.9, eventsAttended365: -0.2, detractor: 0.5, promoter: -0.4 },
    means: { recencyDays: 2, emailOpens90: 0.7, clicks90: 0.3, visits30: 0.5, replies90: 0.2, purchases365: 0.7, daysSincePurchase: 4, eventsAttended365: 0.1, detractor: 0.05, promoter: 0.1 },
    stds: { recencyDays: 2, emailOpens90: 0.8, clicks90: 0.5, visits30: 0.7, replies90: 0.5, purchases365: 0.6, daysSincePurchase: 4, eventsAttended365: 0.3, detractor: 0.2, promoter: 0.3 },
  },
};

export function starterModel(kind: ScoreKind): ModelParams {
  const features = [...FEATURES_OF[kind]];
  const base = STARTER[kind];
  const pick = (source: Partial<Record<Feature, number>>, fallback: number) => Object.fromEntries(features.map((feature) => [feature, source[feature] ?? fallback]));
  return { features, intercept: base.intercept, weights: pick(base.weights, 0), means: pick(base.means, 0), stds: pick(base.stds, 1), bins: {}, shares: {} };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function standardised(params: ModelParams, values: FeatureValues): number[] {
  return params.features.map((feature) => (transform(feature, values[feature] ?? 0) - params.means[feature]!) / (params.stds[feature] || 1));
}

/** The probability (0–1). */
export function probability(params: ModelParams, values: FeatureValues): number {
  const x = standardised(params, values);
  return sigmoid(params.intercept + params.features.reduce((sum, feature, index) => sum + params.weights[feature]! * x[index]!, 0));
}

export function bandOf(score: number): 'high' | 'medium' | 'low' {
  return score >= BAND_HIGH ? 'high' : score >= BAND_MEDIUM ? 'medium' : 'low';
}

export type Reason = { feature: Feature; value: number; direction: 'up' | 'down' };

/** The score 0–100, its band and the (at most 3) features that moved it most. */
export function scoreOf(params: ModelParams, values: FeatureValues): { score: number; band: 'high' | 'medium' | 'low'; reasons: Reason[] } {
  const x = standardised(params, values);
  const contributions = params.features
    .map((feature, index) => ({ feature, contribution: params.weights[feature]! * x[index]! }))
    .filter((item) => Math.abs(item.contribution) >= 0.05)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution) || a.feature.localeCompare(b.feature))
    .slice(0, 3);
  const score = Math.round(probability(params, values) * 100);
  return { score, band: bandOf(score), reasons: contributions.map((item) => ({ feature: item.feature, value: values[item.feature] ?? 0, direction: item.contribution > 0 ? 'up' : 'down' })) };
}

export type Example = { id: string; values: FeatureValues; label: 0 | 1 };

/** Quintile edges (4 inner edges) of the values. */
function quintileEdges(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return [0.2, 0.4, 0.6, 0.8].map((q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!);
}

function binShares(values: number[], edges: number[]): number[] {
  const counts = Array.from({ length: edges.length + 1 }, () => 0);
  for (const value of values) {
    let bin = 0;
    while (bin < edges.length && value > edges[bin]!) bin += 1;
    counts[bin]! += 1;
  }
  return counts.map((count) => (values.length ? count / values.length : 0));
}

/** The area under the ROC curve (ties count half), or null without both classes. */
export function auc(pairs: { p: number; label: 0 | 1 }[]): number | null {
  const positives = pairs.filter((pair) => pair.label === 1);
  const negatives = pairs.filter((pair) => pair.label === 0);
  if (!positives.length || !negatives.length) return null;
  let wins = 0;
  for (const positive of positives) for (const negative of negatives) wins += positive.p > negative.p ? 1 : positive.p === negative.p ? 0.5 : 0;
  return wins / (positives.length * negatives.length);
}

/** In the holdout (a quarter of the examples, chosen by a stable hash of the id)? */
export function inHoldout(id: string): boolean {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 4 === 0;
}

const two = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/** Trains a model (or gives the starter model when there are too few outcomes). */
export function train(kind: ScoreKind, examples: Example[]): { method: 'trained' | 'starter'; params: ModelParams; metrics: ModelMetrics } {
  const positives = examples.filter((example) => example.label === 1).length;
  const negatives = examples.length - positives;
  const baseRate = examples.length ? two(positives / examples.length) : null;
  const features = [...FEATURES_OF[kind]];
  const columns = Object.fromEntries(features.map((feature) => [feature, examples.map((example) => transform(feature, example.values[feature] ?? 0))])) as Record<string, number[]>;
  const bins = Object.fromEntries(features.map((feature) => [feature, examples.length ? quintileEdges(columns[feature]!) : []]));
  const shares = Object.fromEntries(features.map((feature) => [feature, examples.length ? binShares(columns[feature]!, bins[feature]!) : []]));
  if (positives < MIN_CLASS_EXAMPLES || negatives < MIN_CLASS_EXAMPLES || examples.length < MIN_EXAMPLES) {
    const params = { ...starterModel(kind), bins, shares };
    const check = auc(examples.map((example) => ({ p: probability(params, example.values), label: example.label })));
    return { method: 'starter', params, metrics: { examples: examples.length, positives, negatives, auc: check === null ? null : two(check), aucOn: check === null ? null : 'training', baseRate } };
  }
  const useHoldout = examples.length >= 40 && examples.some((example) => inHoldout(example.id) && example.label === 1) && examples.some((example) => inHoldout(example.id) && example.label === 0);
  const fit = useHoldout ? examples.filter((example) => !inHoldout(example.id)) : examples;
  const means: Record<string, number> = {};
  const stds: Record<string, number> = {};
  for (const feature of features) {
    const values = fit.map((example) => transform(feature, example.values[feature] ?? 0));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    means[feature] = mean;
    stds[feature] = Math.sqrt(variance) || 1;
  }
  const params: ModelParams = { features, intercept: 0, weights: Object.fromEntries(features.map((feature) => [feature, 0])), means, stds, bins, shares };
  const rows = fit.map((example) => ({ x: standardised(params, example.values), y: example.label }));
  const rate = 0.3;
  const lambda = 0.01;
  for (let step = 0; step < 400; step += 1) {
    let gradIntercept = 0;
    const grad = features.map(() => 0);
    for (const row of rows) {
      const error = sigmoid(params.intercept + features.reduce((sum, feature, index) => sum + params.weights[feature]! * row.x[index]!, 0)) - row.y;
      gradIntercept += error;
      for (let index = 0; index < features.length; index += 1) grad[index]! += error * row.x[index]!;
    }
    params.intercept -= (rate * gradIntercept) / rows.length;
    features.forEach((feature, index) => {
      params.weights[feature] = params.weights[feature]! - rate * (grad[index]! / rows.length + lambda * params.weights[feature]!);
    });
  }
  const scored = (useHoldout ? examples.filter((example) => inHoldout(example.id)) : examples).map((example) => ({ p: probability(params, example.values), label: example.label }));
  const check = auc(scored);
  return { method: 'trained', params, metrics: { examples: examples.length, positives, negatives, auc: check === null ? null : two(check), aucOn: check === null ? null : useHoldout ? 'holdout' : 'training', baseRate } };
}

/** The population stability index of one feature (bins with no share get a small floor). */
export function psi(expected: number[], actual: number[]): number {
  let total = 0;
  for (let index = 0; index < expected.length; index += 1) {
    const e = Math.max(expected[index] ?? 0, 0.001);
    const a = Math.max(actual[index] ?? 0, 0.001);
    total += (a - e) * Math.log(a / e);
  }
  return total;
}

export type Drift = { level: 'none' | 'moderate' | 'high' | 'unknown'; worst: Feature | null; psi: Record<string, string>; people: number };

/** Drift of the people scored now against the training data. */
export function driftOf(params: ModelParams, population: FeatureValues[]): Drift {
  if (!population.length || !Object.keys(params.bins).length) return { level: 'unknown', worst: null, psi: {}, people: population.length };
  const values: Record<string, string> = {};
  let worst: Feature | null = null;
  let worstValue = 0;
  for (const feature of params.features) {
    const edges = params.bins[feature];
    const expected = params.shares[feature];
    if (!edges?.length || !expected?.length) continue;
    const actual = binShares(population.map((row) => transform(feature, row[feature] ?? 0)), edges);
    const value = psi(expected, actual);
    values[feature] = value.toFixed(3);
    if (value > worstValue) {
      worstValue = value;
      worst = feature;
    }
  }
  return { level: worstValue >= DRIFT_HIGH ? 'high' : worstValue >= DRIFT_MODERATE ? 'moderate' : 'none', worst, psi: values, people: population.length };
}
