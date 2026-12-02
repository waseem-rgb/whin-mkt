// M04-05: the significance maths of an A/B test. Pure (no database, no clock), so every figure is
// tested on known values. Two variants: the two-proportion z-test (pooled). Three or four: the
// chi-square test of independence on the 2 × k table (successes and failures per variant), whose
// p-value has an exact closed form for 1, 2 and 3 degrees of freedom. The leader is then compared
// with the runner-up by the z-test, so "likely real" always means the leader beats the next best.

/** Complementary error function (Numerical Recipes "erfcc": fractional error under 1.2e-7). */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** Two-sided p-value of a standard normal z. */
export function twoSidedP(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

export type ZTest = { z: number; p: number };

/** Two-proportion z-test (pooled): is variant 2's rate different from variant 1's? z > 0: 2 is higher. */
export function twoProportionZ(x1: number, n1: number, x2: number, n2: number): ZTest | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const pooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return { z: 0, p: 1 };
  const z = (x2 / n2 - x1 / n1) / se;
  return { z, p: twoSidedP(z) };
}

/** Upper tail of the chi-square distribution for 1, 2 or 3 degrees of freedom (exact forms). */
export function chiSquareP(statistic: number, df: number): number {
  if (statistic <= 0) return 1;
  if (df === 1) return erfc(Math.sqrt(statistic / 2));
  if (df === 2) return Math.exp(-statistic / 2);
  if (df === 3) return Math.min(1, erfc(Math.sqrt(statistic / 2)) + Math.sqrt((2 * statistic) / Math.PI) * Math.exp(-statistic / 2));
  throw new Error('chiSquareP: 1 to 3 degrees of freedom');
}

export type ChiSquare = { statistic: number; df: number; p: number };

/** Chi-square test of independence on successes / failures of k groups (k = 2 to 4). */
export function chiSquareTest(groups: readonly { successes: number; trials: number }[]): ChiSquare | null {
  if (groups.length < 2 || groups.length > 4 || groups.some((g) => g.trials <= 0)) return null;
  const trials = groups.reduce((sum, g) => sum + g.trials, 0);
  const successes = groups.reduce((sum, g) => sum + g.successes, 0);
  const rate = successes / trials;
  if (rate === 0 || rate === 1) return { statistic: 0, df: groups.length - 1, p: 1 };
  let statistic = 0;
  for (const g of groups) {
    const expectedYes = g.trials * rate;
    const expectedNo = g.trials * (1 - rate);
    statistic += (g.successes - expectedYes) ** 2 / expectedYes + (g.trials - g.successes - expectedNo) ** 2 / expectedNo;
  }
  const df = groups.length - 1;
  return { statistic, df, p: chiSquareP(statistic, df) };
}

/** z for a two-sided 5 % test and for 80 % power. */
export const Z_95 = 1.959963984540054;
export const Z_POWER_80 = 0.8416212335729143;

/**
 * People per variant needed to tell rates p1 and p2 apart (two-sided 5 %, power 80 %), the
 * standard formula for two proportions. null when the rates are equal (no size is enough).
 */
export function sampleSizePerVariant(p1: number, p2: number): number | null {
  if (p1 === p2) return null;
  const mean = (p1 + p2) / 2;
  const a = Z_95 * Math.sqrt(2 * mean * (1 - mean));
  const b = Z_POWER_80 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((a + b) ** 2 / (p1 - p2) ** 2);
}

export type VariantFigures = { label: string; sent: number; successes: number };

export type Verdict =
  /** The leader beats the runner-up and the variants differ overall, at 95 %. */
  | { kind: 'winner'; leader: string; p: number; test: 'z' | 'chi_square'; overallP: number }
  /** Not yet: about `needMore` more people per variant would settle it (null: rates level so far). */
  | { kind: 'too_early'; leader: string | null; needMore: number | null; p: number | null; test: 'z' | 'chi_square'; overallP: number | null }
  /** Nobody has been sent anything yet. */
  | { kind: 'no_data' };

export const ALPHA = 0.05;

/** The plain-words verdict over the variants' figures for one metric. */
export function verdict(variants: readonly VariantFigures[]): Verdict {
  if (variants.length < 2 || variants.some((v) => v.sent <= 0)) return { kind: 'no_data' };
  const test: 'z' | 'chi_square' = variants.length === 2 ? 'z' : 'chi_square';
  const ranked = [...variants].sort((a, b) => b.successes / b.sent - a.successes / a.sent || a.label.localeCompare(b.label));
  const [leader, runnerUp] = [ranked[0]!, ranked[1]!];
  const leaderRate = leader.successes / leader.sent;
  const runnerRate = runnerUp.successes / runnerUp.sent;
  const pair = twoProportionZ(runnerUp.successes, runnerUp.sent, leader.successes, leader.sent)!;
  const overall = test === 'z' ? pair.p : chiSquareTest(variants.map((v) => ({ successes: v.successes, trials: v.sent })))!.p;
  if (leaderRate > runnerRate && pair.p < ALPHA && overall < ALPHA) return { kind: 'winner', leader: leader.label, p: pair.p, test, overallP: overall };
  const needed = sampleSizePerVariant(runnerRate, leaderRate);
  const smallest = Math.min(...variants.map((v) => v.sent));
  return {
    kind: 'too_early',
    leader: leaderRate > runnerRate ? leader.label : null,
    needMore: needed === null ? null : Math.max(needed - smallest, 1),
    p: pair.p,
    test,
    overallP: overall,
  };
}

/** A rate as a percentage with one decimal ("12.3"), from whole counts (no float drift in the text). */
export function ratePercent(successes: number, sent: number): string | null {
  if (sent <= 0) return null;
  const tenths = Math.round((successes * 1000) / sent);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}
