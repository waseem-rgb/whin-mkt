// M13-04: the pacing rules of the Ads agent, with no database (unit-tested in ads-pacing-rules.test.ts).
// Money is in whole cents (paise, fils) as integers; budgets are set in whole currency units.
//  - A spend cap is what is left of a WHIN campaign's budget, or of its budget line, up to its end
//    date (company days, today included). Every active ad campaign mapped to a WHIN campaign shares
//    that campaign's cap and its line's cap.
//  - The hard rule (WD-181): a daily budget may be raised only when, for EVERY cap of the ad
//    campaign, the other active ad campaigns' daily budgets × their days left plus the new budget ×
//    the days left stays within what is left. No cap (not mapped, no budget, no end date): never
//    raised. A cap that has ended (0 days left, WD-186) refuses every raise. Lowering is always
//    allowed (it can only spend less).
//  - WD-186: an ad campaign's planned days on a cap are the cap's days left, but never more than its
//    WHIN campaign's own days left counted from its start (a campaign not started yet is planned
//    over its own run, not from today).
//  - Suggestions: an active campaign on an ended cap is lowered to 0 (it must not spend any more);
//    then lower, so that every cap is kept (exactly what fits, in whole units);
//    then raise the campaigns limited by their budget (spent ≥ 80 % of it on average in the last
//    7 days, with results), best cost per result first, by at most the per-change percent and only
//    within what every cap still allows after the earlier suggestions.

export type Cap = { key: string; kind: 'campaign' | 'line'; label: string; remainingCents: number; daysLeft: number | null };
export type PacedCampaign = {
  id: string;
  name: string;
  active: boolean;
  dailyCents: number | null;
  /** Average spend a day over the last 7 days, and the results in them. */
  avgSpendCents: number;
  results7: number;
  capKeys: string[];
  /** WD-186: days its WHIN campaign still runs, from today or its start (null: no end date known). */
  ownDays?: number | null;
};
export type Suggestion = {
  adCampaignId: string;
  beforeCents: number;
  afterCents: number;
  direction: 'lower' | 'raise';
  confidence: string;
  reasons: { code: string; params?: Record<string, string | number> }[];
  cap: { key: string; kind: 'campaign' | 'line'; remainingCents: number; daysLeft: number | null; plannedCents: number };
};
export type ChangeCheck = { ok: true; cap: Suggestion['cap'] | null } | { ok: false; code: 'ads_pacing_no_cap' | 'ads_pacing_cap' | 'ads_pacing_change_too_big' | 'ads_pacing_no_end' | 'ads_pacing_ended' };

const UNIT = 100;
export const RAISE_WHEN_USED = 0.8;
/** Only raise when the caps leave at least this much more than planned (1.2 = 20 % room). */
export const RAISE_ROOM = 1.2;

/** Days from `today` to `end` (both included); null without an end; 0 when it ended. */
export function daysLeft(today: string, end: string | null): number | null {
  if (!end) return null;
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1;
  return Math.max(0, days);
}

/** Whole cents of a decimal amount string ("1234.5" → 123450). */
export function centsOf(amount: string | number | null | undefined): number {
  if (amount === null || amount === undefined || amount === '') return 0;
  return Math.round(Number(amount) * UNIT);
}

/** A decimal amount string of whole cents (123450 → "1234.50"). */
export function amountOfCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const value = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(value / UNIT)}.${String(value % UNIT).padStart(2, '0')}`;
}

const floorUnits = (cents: number) => Math.floor(Math.max(0, cents) / UNIT) * UNIT;

/** WD-186: the days a campaign is planned to spend on a cap: the cap's days left, at most its own. */
export function plannedDays(campaign: PacedCampaign, cap: Cap): number {
  const days = cap.daysLeft ?? 0;
  return campaign.ownDays === null || campaign.ownDays === undefined ? days : Math.max(0, Math.min(days, campaign.ownDays));
}

/** Whether a cap (or the campaign's own run) has ended: nothing more may be planned on it. */
const ended = (campaign: PacedCampaign, cap: Cap) => cap.daysLeft === 0 || campaign.ownDays === 0;

/** What the other active campaigns on a cap would spend up to its end (planned). */
function plannedOthers(cap: Cap, campaigns: PacedCampaign[], exceptId: string, budgets: ReadonlyMap<string, number>): number {
  if (cap.daysLeft === null) return 0;
  return campaigns.filter((one) => one.id !== exceptId && one.active && one.capKeys.includes(cap.key)).reduce((sum, one) => sum + (budgets.get(one.id) ?? one.dailyCents ?? 0) * plannedDays(one, cap), 0);
}

/**
 * Whether an ad campaign's daily budget may be set to `afterCents` (the tool's and every person's
 * check; enforced in code, never only in a prompt). `maxRaisePercent` null: no per-change limit (an undo).
 */
export function checkChange(input: {
  campaign: PacedCampaign;
  afterCents: number;
  campaigns: PacedCampaign[];
  caps: ReadonlyMap<string, Cap>;
  maxRaisePercent: number | null;
  budgets?: ReadonlyMap<string, number>;
}): ChangeCheck {
  const { campaign, afterCents } = input;
  const before = campaign.dailyCents ?? 0;
  const budgets = input.budgets ?? new Map<string, number>();
  if (afterCents <= before) return { ok: true, cap: null };
  const caps = campaign.capKeys.map((key) => input.caps.get(key)).filter((cap): cap is Cap => cap !== undefined);
  if (caps.length === 0) return { ok: false, code: 'ads_pacing_no_cap' };
  if (caps.some((cap) => cap.daysLeft === null)) return { ok: false, code: 'ads_pacing_no_end' };
  // MF2: an ended campaign or budget line takes no raise at all.
  if (caps.some((cap) => ended(campaign, cap))) return { ok: false, code: 'ads_pacing_ended' };
  if (input.maxRaisePercent !== null && afterCents > Math.floor(before * (1 + input.maxRaisePercent / 100))) return { ok: false, code: 'ads_pacing_change_too_big' };
  let tightest: Suggestion['cap'] | null = null;
  for (const cap of caps) {
    const planned = plannedOthers(cap, input.campaigns, campaign.id, budgets) + afterCents * plannedDays(campaign, cap);
    if (planned > cap.remainingCents) return { ok: false, code: 'ads_pacing_cap' };
    const room = cap.remainingCents - planned;
    if (!tightest || room < tightest.remainingCents - tightest.plannedCents) tightest = { key: cap.key, kind: cap.kind, remainingCents: cap.remainingCents, daysLeft: cap.daysLeft, plannedCents: planned };
  }
  return { ok: true, cap: tightest };
}

/** The day's suggestions (deterministic): lower what would break a cap, then raise what is held back by its budget. */
export function suggest(campaigns: PacedCampaign[], caps: ReadonlyMap<string, Cap>, maxRaisePercent: number): Suggestion[] {
  const budgets = new Map<string, number>(campaigns.map((one) => [one.id, one.dailyCents ?? 0]));
  const out: Suggestion[] = [];
  const live = campaigns.filter((one) => one.active && one.dailyCents !== null && one.capKeys.length > 0);
  // 0. Ended (MF2): an active campaign on a cap that has ended may not spend any more: lowered to 0.
  for (const campaign of live) {
    const cap = campaign.capKeys.map((key) => caps.get(key)).find((one): one is Cap => one !== undefined && ended(campaign, one));
    if (!cap || (campaign.dailyCents ?? 0) <= 0) continue;
    budgets.set(campaign.id, 0);
    out.push({
      adCampaignId: campaign.id,
      beforeCents: campaign.dailyCents ?? 0,
      afterCents: 0,
      direction: 'lower',
      confidence: '0.90',
      reasons: [{ code: 'pacing_cap_ended', params: { remaining: amountOfCents(cap.remainingCents) } }],
      cap: { key: cap.key, kind: cap.kind, remainingCents: cap.remainingCents, daysLeft: 0, plannedCents: 0 },
    });
  }
  // 1. Lower: for each cap planned over what is left, scale its campaigns down to what fits (the same share each).
  const zeroed = new Set(out.map((item) => item.adCampaignId));
  for (const campaign of live) {
    if (out.some((item) => item.adCampaignId === campaign.id)) continue;
    let factor = 1;
    let worst: Suggestion['cap'] | null = null;
    let worstDays = 0;
    for (const key of campaign.capKeys) {
      const cap = caps.get(key);
      if (!cap || cap.daysLeft === null || cap.daysLeft === 0) continue;
      const planned = live.filter((one) => one.capKeys.includes(key)).reduce((sum, one) => sum + (zeroed.has(one.id) ? 0 : (one.dailyCents ?? 0)) * plannedDays(one, cap), 0);
      if (planned <= cap.remainingCents || planned === 0) continue;
      const f = Math.max(0, cap.remainingCents) / planned;
      if (f < factor) {
        factor = f;
        worst = { key, kind: cap.kind, remainingCents: cap.remainingCents, daysLeft: cap.daysLeft, plannedCents: planned };
        // The days shown are the ones this campaign is planned over (its own run when shorter).
        worstDays = plannedDays(campaign, cap);
      }
    }
    if (!worst) continue;
    const after = floorUnits((campaign.dailyCents ?? 0) * factor);
    if (after >= (campaign.dailyCents ?? 0)) continue;
    budgets.set(campaign.id, after);
    out.push({
      adCampaignId: campaign.id,
      beforeCents: campaign.dailyCents ?? 0,
      afterCents: after,
      direction: 'lower',
      confidence: '0.90',
      reasons: [{ code: worst.kind === 'campaign' ? 'pacing_over_campaign_budget' : 'pacing_over_line_budget', params: { remaining: amountOfCents(worst.remainingCents), days: worstDays, planned: amountOfCents(worst.plannedCents) } }],
      cap: worst,
    });
  }
  // 2. Raise: budget-limited campaigns with results, best cost per result first, within every cap.
  const costPerResult = (one: PacedCampaign) => (one.results7 > 0 ? one.avgSpendCents / one.results7 : Number.POSITIVE_INFINITY);
  const raisable = live
    .filter((one) => !out.some((item) => item.adCampaignId === one.id))
    .filter((one) => one.results7 > 0 && (one.dailyCents ?? 0) > 0 && one.avgSpendCents >= RAISE_WHEN_USED * (one.dailyCents ?? 0))
    .sort((a, b) => costPerResult(a) - costPerResult(b) || a.name.localeCompare(b.name));
  for (const campaign of raisable) {
    const before = campaign.dailyCents ?? 0;
    let allowed = floorUnits(Math.floor(before * (1 + maxRaisePercent / 100)));
    let enoughRoom = true;
    for (const key of campaign.capKeys) {
      const cap = caps.get(key);
      const days = cap ? plannedDays(campaign, cap) : 0;
      if (!cap || cap.daysLeft === null || days === 0) {
        enoughRoom = false;
        break;
      }
      const others = plannedOthers(cap, live, campaign.id, budgets);
      if ((others + before * days) * RAISE_ROOM > cap.remainingCents) enoughRoom = false;
      allowed = Math.min(allowed, floorUnits((cap.remainingCents - others) / days));
    }
    if (!enoughRoom || allowed <= before) continue;
    const check = checkChange({ campaign, afterCents: allowed, campaigns: live, caps, maxRaisePercent, budgets });
    if (!check.ok || !check.cap) continue;
    budgets.set(campaign.id, allowed);
    out.push({
      adCampaignId: campaign.id,
      beforeCents: before,
      afterCents: allowed,
      direction: 'raise',
      confidence: '0.70',
      reasons: [
        { code: 'pacing_budget_limited', params: { used: Math.round((campaign.avgSpendCents / before) * 100), results: campaign.results7 } },
        { code: 'pacing_room_left', params: { remaining: amountOfCents(check.cap.remainingCents), days: plannedDays(campaign, caps.get(check.cap.key)!) } },
      ],
      cap: check.cap,
    });
  }
  return out;
}
