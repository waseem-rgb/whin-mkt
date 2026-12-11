// M24: small numeric helpers for the in-house models (no outside library, no outside service).
// Deterministic: the same input always gives the same output.

const LANCZOS = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

/** ln Γ(x) for x > 0 (Lanczos, g = 7; about 15 significant digits). */
export function lgamma(x: number): number {
  if (!(x > 0)) return Number.NaN;
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  const z = x - 1;
  let sum = 0.99999999999980993;
  for (let i = 0; i < LANCZOS.length; i += 1) sum += LANCZOS[i]! / (z + i + 1);
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** The Gauss hypergeometric function ₂F₁(a, b; c; z) for 0 ≤ z < 1, by its series. */
export function hyp2f1(a: number, b: number, c: number, z: number): number {
  if (z === 0) return 1;
  let term = 1;
  let sum = 1;
  for (let n = 0; n < 50_000; n += 1) {
    term *= ((a + n) * (b + n)) / ((c + n) * (n + 1)) * z;
    sum += term;
    if (Math.abs(term) < 1e-14 * Math.abs(sum)) break;
  }
  return sum;
}

/**
 * Minimises f by the Nelder-Mead simplex (standard coefficients), from x0 with a first step of
 * `step` in each direction. Returns the best point and its value.
 */
export function nelderMead(f: (x: number[]) => number, x0: number[], options: { step?: number; maxIterations?: number; tolerance?: number } = {}): { x: number[]; value: number; iterations: number } {
  const n = x0.length;
  const step = options.step ?? 0.5;
  const maxIterations = options.maxIterations ?? 2000;
  const tolerance = options.tolerance ?? 1e-9;
  const safe = (x: number[]) => {
    const value = f(x);
    return Number.isFinite(value) ? value : Number.MAX_VALUE;
  };
  let simplex = [x0, ...x0.map((_, i) => x0.map((value, j) => (i === j ? value + step : value)))].map((x) => ({ x, value: safe(x) }));
  let iterations = 0;
  for (; iterations < maxIterations; iterations += 1) {
    simplex.sort((p, q) => p.value - q.value);
    const best = simplex[0]!;
    const worst = simplex[n]!;
    if (Math.abs(worst.value - best.value) <= tolerance * (Math.abs(best.value) + tolerance)) break;
    const centroid = Array.from({ length: n }, (_, j) => simplex.slice(0, n).reduce((sum, p) => sum + p.x[j]!, 0) / n);
    const along = (t: number) => centroid.map((c, j) => c + t * (worst.x[j]! - c));
    const reflected = along(-1);
    const reflectedValue = safe(reflected);
    if (reflectedValue < best.value) {
      const expanded = along(-2);
      const expandedValue = safe(expanded);
      simplex[n] = expandedValue < reflectedValue ? { x: expanded, value: expandedValue } : { x: reflected, value: reflectedValue };
    } else if (reflectedValue < simplex[n - 1]!.value) {
      simplex[n] = { x: reflected, value: reflectedValue };
    } else {
      const contracted = reflectedValue < worst.value ? along(-0.5) : along(0.5);
      const contractedValue = safe(contracted);
      if (contractedValue < Math.min(reflectedValue, worst.value)) simplex[n] = { x: contracted, value: contractedValue };
      else
        simplex = simplex.map((p, i) => {
          if (i === 0) return p;
          const x = p.x.map((value, j) => best.x[j]! + 0.5 * (value - best.x[j]!));
          return { x, value: safe(x) };
        });
    }
  }
  simplex.sort((p, q) => p.value - q.value);
  return { x: simplex[0]!.x, value: simplex[0]!.value, iterations };
}

/** A stable hash of a text (for holdout picks that never change between runs). */
export function stableHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

/** The q-quantile (0–1) of numbers (nearest rank on the sorted copy). */
export function quantile(values: number[], q: number): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))]!;
}

export const median = (values: number[]) => quantile(values, 0.5);

/** The area under the ROC curve (ties count half), or null without both classes. */
export function auc(pairs: { p: number; label: 0 | 1 }[]): number | null {
  const sorted = [...pairs].sort((a, b) => a.p - b.p);
  const positives = sorted.filter((pair) => pair.label === 1).length;
  const negatives = sorted.length - positives;
  if (!positives || !negatives) return null;
  // Rank sum with average ranks for ties.
  let rankSum = 0;
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.p === sorted[i]!.p) j += 1;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) if (sorted[k]!.label === 1) rankSum += rank;
    i = j + 1;
  }
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

/** Rounds to `digits` decimals and gives a plain number. */
export const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** A decimal money string with 2 decimals (no float ever reaches the database: numeric casts this text). */
export const money = (value: number) => (Math.round(Math.max(0, value) * 100) / 100).toFixed(2);

/** A signed decimal money string with 2 decimals ("-12.34"), for shares that may push a value down (M24-06). */
export const signedMoney = (value: number) => {
  const cents = Math.round(Math.abs(value) * 100);
  return cents === 0 ? '0.00' : `${value < 0 ? '-' : ''}${(cents / 100).toFixed(2)}`;
};
