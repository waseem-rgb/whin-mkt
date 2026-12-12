// M27-03: the statistics of every test (A/B, multivariate, journey, page, offer). Pure (no database,
// no clock), tested on known values. Three methods (WD-382):
// - fixed: the classic two-proportion test, judged only at the planned end (looking earlier and
//   stopping on a good day inflates false winners, so a fixed test never stops early);
// - sequential: an always-valid p-value (mSPRT with a normal mixing distribution, Johari et al.):
//   safe to look at any time; the running minimum over the looks is kept, and it may stop early;
// - bayesian: Beta(1 + successes, 1 + failures) per arm; the probability each arm is best and its
//   expected loss by seeded Monte Carlo (the same figures every time for the same data).
// Guardrails run before any automatic winner; every test gets a confidence, the lift against the
// first arm with a 95% interval and a recommended action.
import { erfc, twoProportionZ } from '../campaigns/ab-stats.js';
import { betaSample, seeded } from '../personal/personal-rules.js';

export const METHODS = ['fixed', 'sequential', 'bayesian'] as const;
export type Method = (typeof METHODS)[number];

export type ArmFigures = { label: string; n: number; x: number; unsubscribes?: number };

export const ALPHA = 0.05;
/** The minimum before any automatic winner (sequential, Bayesian, or a fixed test without a plan). */
export const MIN_TRIALS = 100;
export const MIN_SUCCESSES = 10;
/** A split this unlikely under the planned shares means the set-up is broken (sample ratio mismatch). */
export const SRM_P = 0.001;
/** Bayesian winner: at least this probability to be best and an expected loss under this (rate points). */
export const BAYES_BEST = 0.95;
export const BAYES_LOSS = 0.001;
/** mSPRT mixing variance on the difference in rates (a spread of about 3 points: the effects marketing tests look for). */
export const MSPRT_TAU2 = 0.001;
export const DRAWS = 20_000;

// ------------------------------------------------------------ distributions

/** Standard normal CDF. */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

/** Inverse standard normal CDF (Acklam's algorithm with one Halley step: about 1e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError('normalQuantile: p must be between 0 and 1');
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  let x: number;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  } else if (p <= 1 - low) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  const e = normalCdf(x) - p;
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return x - u / (1 + (x * u) / 2);
}

/** log Γ(x) (Lanczos, g = 7). */
export function logGamma(x: number): number {
  const g = [0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let sum = g[0]!;
  for (let i = 1; i < 9; i += 1) sum += g[i]! / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** Upper regularised incomplete gamma Q(s, x) (series below s + 1, continued fraction above). */
export function gammaQ(s: number, x: number): number {
  if (x <= 0) return 1;
  if (x < s + 1) {
    let term = 1 / s;
    let sum = term;
    for (let n = 1; n < 500; n += 1) {
      term *= x / (s + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return 1 - sum * Math.exp(-x + s * Math.log(x) - logGamma(s));
  }
  let b = x + 1 - s;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i += 1) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.exp(-x + s * Math.log(x) - logGamma(s)) * h;
}

/** Upper tail of the chi-square distribution, any degrees of freedom. */
export function chiSquareSurvival(statistic: number, df: number): number {
  if (statistic <= 0) return 1;
  return Math.min(1, Math.max(0, gammaQ(df / 2, statistic / 2)));
}

/** Chi-square test of independence over k arms (successes and failures). */
export function chiSquareArms(arms: readonly ArmFigures[]): { statistic: number; df: number; p: number } | null {
  if (arms.length < 2 || arms.some((arm) => arm.n <= 0)) return null;
  const n = arms.reduce((sum, arm) => sum + arm.n, 0);
  const rate = arms.reduce((sum, arm) => sum + arm.x, 0) / n;
  if (rate === 0 || rate === 1) return { statistic: 0, df: arms.length - 1, p: 1 };
  let statistic = 0;
  for (const arm of arms) {
    const yes = arm.n * rate;
    const no = arm.n * (1 - rate);
    statistic += (arm.x - yes) ** 2 / yes + (arm.n - arm.x - no) ** 2 / no;
  }
  return { statistic, df: arms.length - 1, p: chiSquareSurvival(statistic, arms.length - 1) };
}

// ------------------------------------------------------------ lift, sequential, Bayesian

export type Lift = { diff: number; low: number; high: number; relative: number | null; relLow: number | null; relHigh: number | null };

/**
 * The arm against the control: the difference in rates with a 95% (Wald, unpooled) interval, and
 * the relative lift (diff / control rate) with its interval by the delta method on the log ratio.
 */
export function liftOf(control: ArmFigures, arm: ArmFigures, confidence = 0.95): Lift | null {
  if (control.n <= 0 || arm.n <= 0) return null;
  const z = normalQuantile(1 - (1 - confidence) / 2);
  const p0 = control.x / control.n;
  const p1 = arm.x / arm.n;
  const se = Math.sqrt((p0 * (1 - p0)) / control.n + (p1 * (1 - p1)) / arm.n);
  const diff = p1 - p0;
  let relative: number | null = null;
  let relLow: number | null = null;
  let relHigh: number | null = null;
  if (control.x > 0 && arm.x > 0) {
    relative = p1 / p0 - 1;
    const seLog = Math.sqrt(1 / arm.x - 1 / arm.n + 1 / control.x - 1 / control.n);
    relLow = Math.exp(Math.log(p1 / p0) - z * seLog) - 1;
    relHigh = Math.exp(Math.log(p1 / p0) + z * seLog) - 1;
  }
  return { diff, low: diff - z * se, high: diff + z * se, relative, relLow, relHigh };
}

/**
 * mSPRT always-valid p-value for the difference of two rates at this look: Λ = √(V/(V+τ²))·exp(τ²θ²/(2V(V+τ²))),
 * p = min(1, 1/Λ). The caller keeps the running minimum over looks (the always-valid p-value).
 */
export function msprtP(control: ArmFigures, arm: ArmFigures, tau2 = MSPRT_TAU2): number {
  if (control.n <= 0 || arm.n <= 0) return 1;
  const p0 = control.x / control.n;
  const p1 = arm.x / arm.n;
  const v = (p0 * (1 - p0)) / control.n + (p1 * (1 - p1)) / arm.n;
  if (v <= 0) return 1;
  const theta = p1 - p0;
  const logLambda = 0.5 * Math.log(v / (v + tau2)) + (tau2 * theta * theta) / (2 * v * (v + tau2));
  return Math.min(1, Math.exp(-logLambda));
}

export type Bayes = { probBest: Record<string, number>; expectedLoss: Record<string, number>; liftLow: Record<string, number>; liftHigh: Record<string, number> };

/** Beta posteriors (uniform prior): each arm's probability to be best, expected loss and relative-lift interval vs the first arm. */
export function bayesOf(arms: readonly ArmFigures[], seed: string, draws = DRAWS): Bayes {
  const random = seeded(Array.from(seed).reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7));
  const wins = new Map(arms.map((arm) => [arm.label, 0]));
  const loss = new Map(arms.map((arm) => [arm.label, 0]));
  const lifts = new Map(arms.map((arm) => [arm.label, [] as number[]]));
  for (let i = 0; i < draws; i += 1) {
    const sample = arms.map((arm) => betaSample(1 + arm.x, 1 + Math.max(arm.n - arm.x, 0), random));
    const best = Math.max(...sample);
    const at = sample.indexOf(best);
    wins.set(arms[at]!.label, wins.get(arms[at]!.label)! + 1);
    arms.forEach((arm, index) => {
      loss.set(arm.label, loss.get(arm.label)! + (best - sample[index]!));
      if (index > 0 && sample[0]! > 0) lifts.get(arm.label)!.push(sample[index]! / sample[0]! - 1);
    });
  }
  const quantile = (values: number[], q: number) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))]!;
  };
  const out: Bayes = { probBest: {}, expectedLoss: {}, liftLow: {}, liftHigh: {} };
  for (const arm of arms) {
    out.probBest[arm.label] = wins.get(arm.label)! / draws;
    out.expectedLoss[arm.label] = loss.get(arm.label)! / draws;
    out.liftLow[arm.label] = quantile(lifts.get(arm.label)!, 0.025);
    out.liftHigh[arm.label] = quantile(lifts.get(arm.label)!, 0.975);
  }
  return out;
}

// ------------------------------------------------------------ sample size

export type SampleSizeInput = { baselinePct: number; minLiftPct: number; variants: number; confidencePct: number; powerPct: number; dailyPeople: number | null };
export type SampleSize = { perVariant: number; total: number; days: number | null; alphaPerComparison: number; target: number };

/**
 * People per variant to find a relative lift of minLift on a baseline rate (two-sided, the given
 * confidence and power); with more than two variants each comparison with the first uses
 * α / (variants − 1) (Bonferroni). Days: total ÷ people per day, rounded up.
 */
export function sampleSize(input: SampleSizeInput): SampleSize | null {
  const p1 = input.baselinePct / 100;
  const p2 = p1 * (1 + input.minLiftPct / 100);
  if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1) || p1 === p2) return null;
  if (!(input.variants >= 2 && input.variants <= 9) || !(input.confidencePct >= 80 && input.confidencePct < 100) || !(input.powerPct >= 50 && input.powerPct < 100)) return null;
  const alpha = (1 - input.confidencePct / 100) / (input.variants - 1);
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(input.powerPct / 100);
  const mean = (p1 + p2) / 2;
  const n = Math.ceil((za * Math.sqrt(2 * mean * (1 - mean)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p2 - p1) ** 2);
  const total = n * input.variants;
  return { perVariant: n, total, days: input.dailyPeople && input.dailyPeople > 0 ? Math.ceil(total / input.dailyPeople) : null, alphaPerComparison: alpha, target: p2 };
}

// ------------------------------------------------------------ guardrails and the assessment

/** Sample ratio mismatch: chi-square goodness of fit of the people per arm against the planned shares. */
export function srmP(observed: readonly number[], shares: readonly number[]): number {
  const total = observed.reduce((sum, n) => sum + n, 0);
  const shareTotal = shares.reduce((sum, s) => sum + s, 0);
  if (total <= 0 || shareTotal <= 0 || observed.length !== shares.length || observed.length < 2) return 1;
  let statistic = 0;
  observed.forEach((n, index) => {
    const expected = (total * shares[index]!) / shareTotal;
    if (expected > 0) statistic += (n - expected) ** 2 / expected;
  });
  return chiSquareSurvival(statistic, observed.length - 1);
}

export type Guardrail = { code: 'enough_people' | 'enough_plan' | 'sample_ratio' | 'unsubscribes'; passed: boolean; params: Record<string, string | number> };

export type Recommendation =
  | 'no_data'
  | 'send_winner'
  | 'keep_running'
  | 'wait_for_end'
  | 'stop_no_difference'
  | 'check_setup'
  | 'guardrail_hurt';

export type Assessment = {
  method: Method;
  /** The best arm so far (null: level or no data). */
  leader: string | null;
  /** fixed / sequential: 1 − p (the leader against the runner-up); bayesian: the leader's probability to be best. */
  confidence: number | null;
  p: number | null;
  /** The leader against the first arm (or the second arm against the first when the first leads). */
  lift: (Lift & { arm: string; against: string }) | null;
  bayes: Bayes | null;
  guardrails: Guardrail[];
  /** A winner the statistics and the guardrails allow (null otherwise). */
  winner: string | null;
  recommendation: { code: Recommendation; params: Record<string, string | number> };
};

export type AssessInput = {
  method: Method;
  arms: readonly ArmFigures[];
  /** The planned split (shares, any scale) for the sample-ratio check; omit when the split is adaptive (bandits). */
  shares?: readonly number[] | null;
  /** A fixed test's planned people per arm (from the calculator), if given. */
  plannedPerArm?: number | null;
  /** True once a fixed test's planned end has come (it is judged only then). */
  ended: boolean;
  /** The running minimum of the sequential p-value so far (always-valid); null at the first look. */
  previousSeqP?: number | null;
  seed: string;
};

/** The leader, its confidence, the lift, the guardrails, a winner when allowed and the recommended action. */
export function assess(input: AssessInput): Assessment & { seqP: number | null } {
  const arms = input.arms;
  const base: Assessment & { seqP: number | null } = { method: input.method, leader: null, confidence: null, p: null, lift: null, bayes: null, guardrails: [], winner: null, recommendation: { code: 'no_data', params: {} }, seqP: input.previousSeqP ?? null };
  if (arms.length < 2 || arms.some((arm) => arm.n <= 0)) return base;
  const rate = (arm: ArmFigures) => arm.x / arm.n;
  const ranked = [...arms].sort((a, b) => rate(b) - rate(a) || a.label.localeCompare(b.label));
  const [top, second] = [ranked[0]!, ranked[1]!];
  const level = rate(top) === rate(second);
  const leader = level ? null : top.label;
  const first = arms[0]!;
  const liftArm = leader && leader !== first.label ? arms.find((arm) => arm.label === leader)! : arms[1]!;
  const lift = liftOf(first, liftArm);

  // The guardrails (all methods).
  const guardrails: Guardrail[] = [];
  const smallest = arms.reduce((min, arm) => (arm.n < min.n ? arm : min), arms[0]!);
  const fewest = Math.min(...arms.map((arm) => arm.x));
  if (input.method === 'fixed' && input.plannedPerArm) guardrails.push({ code: 'enough_plan', passed: smallest.n >= input.plannedPerArm, params: { have: smallest.n, need: input.plannedPerArm } });
  else guardrails.push({ code: 'enough_people', passed: smallest.n >= MIN_TRIALS && fewest >= MIN_SUCCESSES, params: { have: smallest.n, need: MIN_TRIALS, successes: fewest, needSuccesses: MIN_SUCCESSES } });
  if (input.shares && input.shares.length === arms.length) {
    const p = srmP(arms.map((arm) => arm.n), input.shares);
    guardrails.push({ code: 'sample_ratio', passed: p >= SRM_P, params: { p: Number(p.toFixed(6)) } });
  }
  if (leader && leader !== first.label && arms.every((arm) => arm.unsubscribes !== undefined)) {
    const lead = arms.find((arm) => arm.label === leader)!;
    const worse = twoProportionZ(first.unsubscribes!, first.n, lead.unsubscribes!, lead.n);
    const hurt = worse !== null && worse.z > 0 && worse.p < ALPHA;
    guardrails.push({ code: 'unsubscribes', passed: !hurt, params: { leader: (lead.unsubscribes! / lead.n) * 100, first: (first.unsubscribes! / first.n) * 100 } });
  }
  const guardsPass = guardrails.every((g) => g.passed);

  // The method's verdict on the leader.
  let significant = false;
  let confidence: number | null = null;
  let p: number | null = null;
  let bayes: Bayes | null = null;
  let seqP = input.previousSeqP ?? null;
  if (input.method === 'bayesian') {
    bayes = bayesOf(arms, input.seed);
    const best = Object.entries(bayes.probBest).sort((a, b) => b[1] - a[1])[0]!;
    confidence = best[1];
    significant = !level && best[0] === leader && best[1] >= BAYES_BEST && bayes.expectedLoss[best[0]]! < BAYES_LOSS;
  } else {
    const pair = twoProportionZ(second.x, second.n, top.x, top.n)!;
    const overall = arms.length > 2 ? chiSquareArms(arms)!.p : pair.p;
    if (input.method === 'sequential') {
      // Each comparison's always-valid p is corrected for the number of comparisons (Bonferroni).
      const look = Math.min(1, msprtP(second, top) * (arms.length - 1));
      seqP = seqP === null ? look : Math.min(seqP, look);
      p = seqP;
    } else p = Math.max(pair.p, overall);
    confidence = 1 - p;
    significant = !level && p < ALPHA && (input.method === 'sequential' || overall < ALPHA);
  }

  const out = { ...base, leader, confidence, p, lift: lift ? { ...lift, arm: liftArm.label, against: first.label } : null, bayes, guardrails, seqP };
  const failed = guardrails.find((g) => !g.passed);
  const mayDecide = input.method !== 'fixed' || input.ended;
  if (failed?.code === 'sample_ratio') return { ...out, recommendation: { code: 'check_setup', params: failed.params } };
  if (failed?.code === 'unsubscribes' && significant) return { ...out, recommendation: { code: 'guardrail_hurt', params: failed.params } };
  if (significant && guardsPass && mayDecide) return { ...out, winner: leader, recommendation: { code: 'send_winner', params: { label: leader! } } };
  if (input.method === 'fixed' && !input.ended) return { ...out, recommendation: { code: 'wait_for_end', params: {} } };
  // No winner: is the difference too small to matter, or is more data needed?
  const sized = sampleSizeFor(second, top);
  if (lift && Math.abs(lift.high - lift.low) < 0.01 && lift.low < 0 && lift.high > 0 && guardsPass) return { ...out, recommendation: { code: 'stop_no_difference', params: {} } };
  return { ...out, recommendation: { code: 'keep_running', params: sized === null ? {} : { more: Math.max(sized - smallest.n, 1) } } };
}

/** People per arm to tell these two rates apart (5%, 80%); null when they are level. */
function sampleSizeFor(a: ArmFigures, b: ArmFigures): number | null {
  const p1 = a.x / a.n;
  const p2 = b.x / b.n;
  if (p1 === p2 || p1 <= 0 || p1 >= 1 || p2 <= 0 || p2 >= 1) return null;
  const mean = (p1 + p2) / 2;
  const za = normalQuantile(0.975);
  const zb = normalQuantile(0.8);
  return Math.ceil((za * Math.sqrt(2 * mean * (1 - mean)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p2 - p1) ** 2);
}
