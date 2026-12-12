// M28-03: incrementality from holdouts, with no database (unit-tested in lift-rules.test.ts). WD-403.
//  - Audience tests: each person's group comes from a stable hash of the test and the person, so the
//    same person is always in the same group; the lift is the difference in conversion rate between
//    the treatment and the holdout, with a 95% interval (normal approximation), and the relative lift.
//  - Geo tests: the control cities, scaled by how the test cities compared with them in the
//    pre-period, give the counterfactual for the test period; the lift is actual − counterfactual, with
//    a 95% interval from a seeded bootstrap of the days.
//  - "proven" only when the whole interval is above zero; "not enough data" says what is missing.
import { quantile, stableHash } from '../predictive/numeric.js';
import { random } from '../predictive/simulate.js';

export const MIN_GROUP = 100;
export const MIN_CONVERTERS = 10;
export const MIN_PRE_DAYS = 14;
export const MIN_TEST_DAYS = 7;
export const MIN_PRE_OUTCOMES = 30;
export const BOOTSTRAP = 1000;
const Z95 = 1.959964;

export type Arm = 'treatment' | 'holdout';

/** The group of a person in a test: holdout when the hash falls under the holdout share (5–50%). */
export function armOf(testId: string, contactId: string, holdoutPct: number): Arm {
  return stableHash(`${testId}:${contactId}`) % 10_000 < holdoutPct * 100 ? 'holdout' : 'treatment';
}

export type Group = { people: number; converters: number; revenue: number };
export type Missing = { what: string; have: number; need: number };
export type Interval = { estimate: number; low: number; high: number };
export type Verdict = 'proven' | 'not_proven' | 'not_enough_data';

export function audienceLift(treatment: Group, holdout: Group) {
  const rate = (group: Group) => (group.people ? group.converters / group.people : 0);
  const perPerson = (group: Group) => (group.people ? group.revenue / group.people : 0);
  const missing: Missing[] = [];
  if (treatment.people < MIN_GROUP) missing.push({ what: 'treatment', have: treatment.people, need: MIN_GROUP });
  if (holdout.people < MIN_GROUP) missing.push({ what: 'holdout', have: holdout.people, need: MIN_GROUP });
  if (treatment.converters + holdout.converters < MIN_CONVERTERS) missing.push({ what: 'converters', have: treatment.converters + holdout.converters, need: MIN_CONVERTERS });
  const groups = {
    treatment: { ...treatment, rate: rate(treatment), revenuePerPerson: perPerson(treatment) },
    holdout: { ...holdout, rate: rate(holdout), revenuePerPerson: perPerson(holdout) },
  };
  if (missing.length) return { verdict: 'not_enough_data' as Verdict, missing, difference: null, relative: null, extraConverters: null, ...groups };
  const p1 = rate(treatment);
  const p2 = rate(holdout);
  const diff = p1 - p2;
  const se = Math.sqrt((p1 * (1 - p1)) / treatment.people + (p2 * (1 - p2)) / holdout.people);
  const difference: Interval = { estimate: diff, low: diff - Z95 * se, high: diff + Z95 * se };
  const relative: Interval | null = p2 > 0 ? { estimate: diff / p2, low: difference.low / p2, high: difference.high / p2 } : null;
  return {
    verdict: (difference.low > 0 ? 'proven' : 'not_proven') as Verdict,
    missing,
    difference,
    relative,
    // People who converted because of the campaign (treatment size × the difference).
    extraConverters: { estimate: diff * treatment.people, low: difference.low * treatment.people, high: difference.high * treatment.people },
    ...groups,
  };
}

export type GeoDays = { pre: { test: number; control: number }[]; during: { test: number; control: number }[] };

/** The geo lift: actual test-city outcome in the test period against the scaled control cities. */
export function geoLift(days: GeoDays, seed = 2028) {
  const sum = (list: { test: number; control: number }[], key: 'test' | 'control') => list.reduce((total, day) => total + day[key], 0);
  const missing: Missing[] = [];
  if (days.pre.length < MIN_PRE_DAYS) missing.push({ what: 'pre_days', have: days.pre.length, need: MIN_PRE_DAYS });
  if (days.during.length < MIN_TEST_DAYS) missing.push({ what: 'test_days', have: days.during.length, need: MIN_TEST_DAYS });
  const preOutcomes = sum(days.pre, 'test') + sum(days.pre, 'control');
  if (preOutcomes < MIN_PRE_OUTCOMES) missing.push({ what: 'pre_outcomes', have: Math.round(preOutcomes), need: MIN_PRE_OUTCOMES });
  if (sum(days.pre, 'control') <= 0 && !missing.some((item) => item.what === 'pre_outcomes')) missing.push({ what: 'control_outcomes', have: 0, need: 1 });
  const figures = { actual: sum(days.during, 'test'), controlDuring: sum(days.during, 'control'), testPre: sum(days.pre, 'test'), controlPre: sum(days.pre, 'control') };
  if (missing.length) return { verdict: 'not_enough_data' as Verdict, missing, counterfactual: null, lift: null, relative: null, ...figures };
  const estimate = (pre: { test: number; control: number }[], during: { test: number; control: number }[]) => {
    const controlPre = sum(pre, 'control');
    if (controlPre <= 0) return null;
    const counterfactual = (sum(pre, 'test') / controlPre) * sum(during, 'control');
    return { counterfactual, lift: sum(during, 'test') - counterfactual };
  };
  const point = estimate(days.pre, days.during)!;
  const rand = random(seed);
  const pick = <T>(list: T[]) => Array.from({ length: list.length }, () => list[Math.floor(rand() * list.length)]!);
  const lifts: number[] = [];
  const relatives: number[] = [];
  for (let i = 0; i < BOOTSTRAP; i++) {
    const again = estimate(pick(days.pre), pick(days.during));
    if (!again) continue;
    lifts.push(again.lift);
    if (again.counterfactual > 0) relatives.push(again.lift / again.counterfactual);
  }
  const lift: Interval = { estimate: point.lift, low: quantile(lifts, 0.025), high: quantile(lifts, 0.975) };
  const relative: Interval | null = point.counterfactual > 0 && relatives.length ? { estimate: point.lift / point.counterfactual, low: quantile(relatives, 0.025), high: quantile(relatives, 0.975) } : null;
  return { verdict: (lift.low > 0 ? 'proven' : 'not_proven') as Verdict, missing, counterfactual: point.counterfactual, lift, relative, ...figures };
}
