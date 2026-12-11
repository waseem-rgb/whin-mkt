// M24-03: lookalike audiences, the pure part (WD-275).
//  - Signals: the M17 behaviour features (engagement counts and recency, purchases; never a protected
//    or sensitive attribute), transformed as the scores do and standardised over the seed and the
//    candidates together.
//  - The seed's profile is the mean of its members' standardised signals. A candidate's similarity
//    is 1 / (1 + the root mean square distance to that profile) over the signals that set the seed
//    apart (|profile| ≥ DISTINCT), or all signals when none does.
//  - Reasons: the signals that set the seed apart where the candidate is closest to it.
//  - Holdout: a quarter of the seed (by a stable hash) is left out of the profile and ranked among
//    the candidates; the share of them inside the audience, against the share chance would give.
import { FEATURES, type Feature, type FeatureValues, transform } from '../autopilot/predict-rules.js';
import { round, stableHash } from './numeric.js';

export const MIN_SEED = 20;
export const MAX_SIZE = 5000;
export const DISTINCT = 0.25;

export type Ranked = { id: string; similarity: number; reasons: { feature: Feature; direction: 'up' | 'down' }[] };
export type LookalikeMetrics = { seed: number; candidates: number; size: number; heldOut: number; foundInAudience: number; recall: number; chance: number; lift: number | null; signals: { feature: Feature; direction: 'up' | 'down' }[] };

type Row = { id: string; x: number[] };

function standardise(rows: { id: string; values: FeatureValues }[]): Row[] {
  const columns = FEATURES.map((feature) => rows.map((row) => transform(feature, row.values[feature] ?? 0)));
  const stats = columns.map((column) => {
    const mean = column.reduce((sum, value) => sum + value, 0) / Math.max(1, column.length);
    const sd = Math.sqrt(column.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, column.length)) || 1;
    return { mean, sd };
  });
  return rows.map((row, index) => ({ id: row.id, x: columns.map((column, f) => (column[index]! - stats[f]!.mean) / stats[f]!.sd) }));
}

function profileOf(rows: Row[]): number[] {
  return FEATURES.map((_, f) => rows.reduce((sum, row) => sum + row.x[f]!, 0) / Math.max(1, rows.length));
}

function ranker(profile: number[]) {
  const distinct = profile.map((value, f) => (Math.abs(value) >= DISTINCT ? f : -1)).filter((f) => f >= 0);
  const used = distinct.length ? distinct : FEATURES.map((_, f) => f);
  return (row: Row): Ranked => {
    const distance = Math.sqrt(used.reduce((sum, f) => sum + (row.x[f]! - profile[f]!) ** 2, 0) / used.length);
    const reasons = distinct
      .map((f) => ({ f, closeness: Math.abs(profile[f]!) - Math.abs(row.x[f]! - profile[f]!) }))
      .filter((item) => item.closeness > 0 && Math.sign(row.x[item.f]!) === Math.sign(profile[item.f]!))
      .sort((a, b) => b.closeness - a.closeness || a.f - b.f)
      .slice(0, 3)
      .map((item) => ({ feature: FEATURES[item.f]!, direction: profile[item.f]! > 0 ? ('up' as const) : ('down' as const) }));
    return { id: row.id, similarity: round(1 / (1 + distance), 4), reasons };
  };
}

const heldOut = (id: string) => stableHash(`lookalike:${id}`) % 4 === 0;
const order = (a: Ranked, b: Ranked) => b.similarity - a.similarity || a.id.localeCompare(b.id);

/**
 * Ranks the candidates by similarity to the seed and checks the method on a held-out quarter of
 * the seed. `size` is capped at MAX_SIZE and at the number of candidates.
 */
export function lookalike(seed: { id: string; values: FeatureValues }[], candidates: { id: string; values: FeatureValues }[], size: number): { audience: Ranked[]; metrics: LookalikeMetrics } {
  const rows = standardise([...seed, ...candidates]);
  const seedIds = new Set(seed.map((row) => row.id));
  const seedRows = rows.filter((row) => seedIds.has(row.id));
  const candidateRows = rows.filter((row) => !seedIds.has(row.id));
  const wanted = Math.max(0, Math.min(size, MAX_SIZE, candidateRows.length));

  // The holdout: profile from three quarters, the rest ranked among the candidates.
  const train = seedRows.filter((row) => !heldOut(row.id));
  const test = seedRows.filter((row) => heldOut(row.id));
  const checkRank = ranker(profileOf(train.length ? train : seedRows));
  const pool = [...candidateRows, ...test].map(checkRank).sort(order);
  const cutoff = Math.min(wanted, pool.length);
  const testIds = new Set(test.map((row) => row.id));
  const found = pool.slice(0, cutoff).filter((row) => testIds.has(row.id)).length;
  const recall = test.length ? found / test.length : 0;
  const chance = pool.length ? cutoff / pool.length : 0;

  const profile = profileOf(seedRows);
  const audience = candidateRows.map(ranker(profile)).sort(order).slice(0, wanted);
  const signals = profile
    .map((value, f) => ({ f, value }))
    .filter((item) => Math.abs(item.value) >= DISTINCT)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.f - b.f)
    .slice(0, 4)
    .map((item) => ({ feature: FEATURES[item.f]!, direction: item.value > 0 ? ('up' as const) : ('down' as const) }));
  return {
    audience,
    metrics: { seed: seed.length, candidates: candidateRows.length, size: wanted, heldOut: test.length, foundInAudience: found, recall: round(recall, 3), chance: round(chance, 3), lift: test.length && chance ? round(recall / chance, 2) : null, signals },
  };
}
