// M06-01: warm-up guidance (WD-37). A new sending domain or a dedicated IP has no reputation yet:
// mailbox providers trust it slowly. The plan is a daily volume ladder; while it runs, the day's
// step is the suggested daily limit and the effective daily limit is the lower of it and the
// configured limit (used by M06-03 throttling).

/** Emails per day, day 1 to day 14. After day 14 the configured limit applies. */
export const WARMUP_LADDER = [50, 100, 200, 400, 800, 1_500, 3_000, 5_000, 8_000, 12_000, 18_000, 25_000, 35_000, 50_000] as const;

export type WarmupPlan = {
  /** Whether a warm-up applies (new domain or dedicated IP, and not switched off). */
  active: boolean;
  /** 1-based day of the plan today; null before it starts (domain not verified yet). */
  day: number | null;
  /** Today's suggested daily limit; null when no warm-up applies or it is finished. */
  suggestedToday: number | null;
  finished: boolean;
  steps: { day: number; limit: number }[];
};

/** Whole days between two dates (UTC calendar days). */
function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.floor((b - a) / 86_400_000);
}

export function warmupPlan(input: { enabled: boolean; startedOn: Date | null }, now: Date): WarmupPlan {
  const steps = WARMUP_LADDER.map((limit, index) => ({ day: index + 1, limit }));
  if (!input.enabled) return { active: false, day: null, suggestedToday: null, finished: false, steps };
  if (!input.startedOn) return { active: true, day: null, suggestedToday: WARMUP_LADDER[0], finished: false, steps };
  const day = Math.max(1, daysBetween(input.startedOn, now) + 1);
  const finished = day > WARMUP_LADDER.length;
  return { active: true, day, suggestedToday: finished ? null : WARMUP_LADDER[day - 1]!, finished, steps };
}

/** The limits sending uses: the configured ones, with the day's warm-up step as a ceiling. */
export function effectiveLimits(configured: { perSecond: number; perDay: number }, plan: WarmupPlan | null) {
  const ceiling = plan?.active && plan.suggestedToday !== null ? plan.suggestedToday : null;
  return { perSecond: configured.perSecond, perDay: ceiling === null ? configured.perDay : Math.min(configured.perDay, ceiling), warmupCeiling: ceiling };
}
