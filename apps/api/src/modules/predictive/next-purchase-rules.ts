// M24-02: next purchase date, the pure part (WD-272).
//  - For people with at least two purchase days: their mean gap between purchases, pulled towards
//    the company's typical (median) gap when they have few gaps (shrinkage with weight SHRINK), so
//    one lucky short gap does not promise a purchase next week.
//  - Expected date = last purchase + that gap, with a window of ± half the gap (at least 7 days).
//    Past the window's end the person is Overdue.
//  - Holdout: the same rule at a cut-off HOLDOUT_DAYS ago; for people whose window starts after the
//    cut-off and could be judged by now, the share whose real next purchase fell inside it, and the
//    mean error in days — next to the same window around the company's typical gap only.
import { HOLDOUT_DAYS, type History } from './clv-rules.js';
import { median, round } from './numeric.js';

export const SHRINK = 2;
export const MIN_WINDOW_DAYS = 7;
export const MIN_REPEAT_PEOPLE = 20;
export const MIN_JUDGED = 20;

export type NextPurchase = { lastDay: number; gapDays: number; expectedDay: number; fromDay: number; toDay: number; status: 'upcoming' | 'overdue'; purchases: number };
export type NextPurchaseParams = { typicalGapDays: number };
export type NextPurchaseMetrics = { people: number; typicalGapDays: number; holdout: { cutoff: number; days: number; judged: number; hitRate: number; baselineHitRate: number; meanErrorDays: number | null } };
export type NextPurchaseRefusal = { code: 'too_few_repeat_buyers' | 'too_few_to_check'; have: number; need: number };

/** The distinct purchase days of a history, up to a day. */
export function purchaseDays(history: History, endDay: number): number[] {
  return [...new Set(history.purchases.filter((purchase) => purchase.day <= endDay).map((purchase) => purchase.day))].sort((a, b) => a - b);
}

const gapsOf = (days: number[]) => days.slice(1).map((day, index) => day - days[index]!);

/** The company's typical gap (median of every gap of every repeat buyer), or null without repeat buyers. */
export function typicalGap(histories: History[], endDay: number): { gap: number | null; people: number } {
  const all: number[] = [];
  let people = 0;
  for (const history of histories) {
    const gaps = gapsOf(purchaseDays(history, endDay));
    if (gaps.length) people += 1;
    for (const gap of gaps) all.push(gap);
  }
  return { gap: all.length ? median(all) : null, people };
}

function windowAround(lastDay: number, gap: number, endDay: number, purchases: number): NextPurchase {
  const half = Math.max(MIN_WINDOW_DAYS, Math.round(gap / 2));
  const expectedDay = lastDay + Math.round(gap);
  return { lastDay, gapDays: Math.round(gap), expectedDay, fromDay: expectedDay - half, toDay: expectedDay + half, status: endDay > expectedDay + half ? 'overdue' : 'upcoming', purchases };
}

/** One person's next purchase (null with fewer than two purchase days). */
export function nextPurchaseOf(params: NextPurchaseParams, history: History, endDay: number): NextPurchase | null {
  const days = purchaseDays(history, endDay);
  if (days.length < 2) return null;
  const gaps = gapsOf(days);
  const gap = (gaps.reduce((sum, value) => sum + value, 0) + SHRINK * params.typicalGapDays) / (gaps.length + SHRINK);
  return windowAround(days.at(-1)!, gap, endDay, days.length);
}

/** Fits (the typical gap) after the holdout check, or refuses. */
export function fitNextPurchase(histories: History[], endDay: number): { outcome: 'fitted'; params: NextPurchaseParams; metrics: NextPurchaseMetrics } | { outcome: 'refused'; refusal: NextPurchaseRefusal } {
  const now = typicalGap(histories, endDay);
  if (now.gap === null || now.people < MIN_REPEAT_PEOPLE) return { outcome: 'refused', refusal: { code: 'too_few_repeat_buyers', have: now.people, need: MIN_REPEAT_PEOPLE } };
  const cutoff = endDay - HOLDOUT_DAYS;
  const before = typicalGap(histories, cutoff);
  let judged = 0;
  let hits = 0;
  let baselineHits = 0;
  let errorSum = 0;
  let errorCount = 0;
  if (before.gap !== null) {
    for (const history of histories) {
      const predicted = nextPurchaseOf({ typicalGapDays: before.gap }, history, cutoff);
      // Only windows that start after the cut-off and end by now can be judged fairly.
      if (!predicted || predicted.fromDay <= cutoff || predicted.toDay > endDay) continue;
      const next = history.purchases.map((purchase) => purchase.day).filter((day) => day > cutoff && day <= endDay).sort((a, b) => a - b)[0];
      const baseline = windowAround(predicted.lastDay, before.gap, cutoff, predicted.purchases);
      judged += 1;
      if (next !== undefined && next >= predicted.fromDay && next <= predicted.toDay) hits += 1;
      if (next !== undefined && next >= baseline.fromDay && next <= baseline.toDay) baselineHits += 1;
      if (next !== undefined) {
        errorSum += Math.abs(next - predicted.expectedDay);
        errorCount += 1;
      }
    }
  }
  if (judged < MIN_JUDGED) return { outcome: 'refused', refusal: { code: 'too_few_to_check', have: judged, need: MIN_JUDGED } };
  return {
    outcome: 'fitted',
    params: { typicalGapDays: now.gap },
    metrics: { people: now.people, typicalGapDays: now.gap, holdout: { cutoff, days: HOLDOUT_DAYS, judged, hitRate: round(hits / judged, 3), baselineHitRate: round(baselineHits / judged, 3), meanErrorDays: errorCount ? round(errorSum / errorCount, 1) : null } },
  };
}
