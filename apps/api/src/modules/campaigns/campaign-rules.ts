// M04-01, M04-04: the campaign's statuses and the moves between them, reading a campaign from a
// request body, and the approval rules (pure, so they are tested without a database).
import type { FieldProblem } from '../../errors/api-error.js';
import { compareAmounts, normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { isUuid } from '../contacts/contact-input.js';
import { CHANNELS, type Channel, fromUnits, isDate } from '../planning/plan-rules.js';
import type { SegmentPurpose } from '../segments/segment-rules.js';
import { isCost } from './activity-rules.js';
import { isPlainName } from './name-rules.js';

export const CAMPAIGN_APPROVAL = 'campaign.approval';

export const STATUSES = ['draft', 'awaiting_approval', 'scheduled', 'running', 'paused', 'completed', 'archived'] as const;
export type CampaignStatus = (typeof STATUSES)[number];
export const OBJECTIVES = ['awareness', 'leads', 'sales', 'retention', 'event', 'other'] as const;
export type Objective = (typeof OBJECTIVES)[number];
export { CHANNELS, type Channel };

/** Manual moves (permission campaigns:edit). Submit and the Inbox decisions are their own steps; the scheduler moves by date. */
export const MANUAL_MOVES = {
  pause: { from: ['running'], to: 'paused' },
  resume: { from: ['paused'], to: 'running' },
  complete: { from: ['running', 'paused'], to: 'completed' },
  archive: { from: ['draft', 'paused', 'completed'], to: 'archived' },
} as const satisfies Record<string, { from: readonly CampaignStatus[]; to: CampaignStatus }>;
export type ManualMove = keyof typeof MANUAL_MOVES;

/** Every move the status machine allows (anything else is refused). */
export const ALLOWED: Record<CampaignStatus, readonly CampaignStatus[]> = {
  draft: ['awaiting_approval', 'scheduled', 'running', 'archived'],
  awaiting_approval: ['draft', 'scheduled', 'running'],
  scheduled: ['running', 'completed', 'awaiting_approval'],
  running: ['paused', 'completed', 'awaiting_approval'],
  paused: ['running', 'completed', 'archived', 'awaiting_approval'],
  completed: ['archived'],
  archived: [],
};

export function canMove(from: CampaignStatus, to: CampaignStatus): boolean {
  return ALLOWED[from].includes(to);
}

/** Changes to these need approval again once a campaign was approved. */
// M04-05: 'abTests' is the campaign's A/B tests as text (message content of the variants).
// M04 system test (MF2): the plan and the budget line the money comes from are material too.
export const MATERIAL = ['segmentIds', 'channels', 'message', 'startsOn', 'endsOn', 'budget', 'abTests', 'planId', 'slotId'] as const;
export type Material = {
  segmentIds: string[];
  channels: Channel[];
  message: string;
  startsOn: string | null;
  endsOn: string | null;
  budget: string | null;
  abTests?: string | null;
  planId?: string | null;
  slotId?: string | null;
};
/** Approved before the budget line was material: an older snapshot has no planId/slotId (not compared). */
const LATER_MATERIAL: readonly string[] = ['planId', 'slotId'];

export type CampaignInput = {
  name?: string;
  objective?: Objective;
  brandId?: string | null;
  planId?: string | null;
  goalId?: string | null;
  slotId?: string | null;
  segmentIds?: string[];
  channels?: Channel[];
  message?: string;
  startsOn?: string | null;
  endsOn?: string | null;
  budget?: string | null;
  leadSource?: string | null;
};

export const INPUT_FIELDS = ['name', 'objective', 'brandId', 'planId', 'goalId', 'slotId', 'segmentIds', 'channels', 'message', 'startsOn', 'endsOn', 'budget', 'leadSource'] as const;
const LEAD_SOURCE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * Reads the fields present in the body; each wrong one is a field problem. The budget may have no
 * more decimals than the company's currency allows (MF1: the same rule as activity costs).
 */
export function readInput(body: Record<string, unknown>, currency: string, problems: FieldProblem[]): CampaignInput {
  const out: CampaignInput = {};
  const has = (key: string) => Object.hasOwn(body, key);
  if (has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120 || !isPlainName(name)) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
    else out.name = name;
  }
  if (has('objective')) {
    if (!(OBJECTIVES as readonly unknown[]).includes(body.objective)) problems.push({ field: 'objective', code: 'invalid_choice' });
    else out.objective = body.objective as Objective;
  }
  for (const key of ['brandId', 'planId', 'goalId', 'slotId'] as const) {
    if (!has(key)) continue;
    const value = body[key];
    if (value === null || value === '') out[key] = null;
    else if (isUuid(value)) out[key] = value;
    else problems.push({ field: key, code: 'field_invalid' });
  }
  if (has('segmentIds')) {
    const ids = body.segmentIds;
    if (!Array.isArray(ids) || ids.length > 20 || !ids.every(isUuid)) problems.push({ field: 'segmentIds', code: 'field_invalid' });
    else out.segmentIds = [...new Set(ids)];
  }
  if (has('channels')) {
    const list = body.channels;
    if (!Array.isArray(list) || !list.every((item) => (CHANNELS as readonly unknown[]).includes(item))) problems.push({ field: 'channels', code: 'invalid_choice' });
    else out.channels = CHANNELS.filter((channel) => list.includes(channel));
  }
  if (has('message')) {
    if (typeof body.message !== 'string' || body.message.length > 2000) problems.push({ field: 'message', code: 'field_invalid' });
    else out.message = body.message.trim();
  }
  for (const key of ['startsOn', 'endsOn'] as const) {
    if (!has(key)) continue;
    const value = body[key];
    if (value === null || value === '') out[key] = null;
    else if (isDate(value)) out[key] = value;
    else problems.push({ field: key, code: 'field_invalid' });
  }
  if (has('budget')) {
    const value = body.budget;
    if (value === null || value === '') out.budget = null;
    else if (isCost(value, currency)) out.budget = normaliseAmount(value);
    else problems.push({ field: 'budget', code: 'field_invalid' });
  }
  if (has('leadSource')) {
    const value = body.leadSource;
    if (value === null || value === '') out.leadSource = null;
    else if (typeof value === 'string' && LEAD_SOURCE.test(value.trim())) out.leadSource = value.trim();
    else problems.push({ field: 'leadSource', code: 'field_invalid' });
  }
  return out;
}

/** What must be filled in before Submit. */
export function missingForSubmit(c: { name: string; segmentIds: string[]; channels: string[]; message: string; startsOn: string | null; endsOn: string | null; budget: string | null }): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (!c.segmentIds.length) problems.push({ field: 'segmentIds', code: 'field_required' });
  if (!c.channels.length) problems.push({ field: 'channels', code: 'field_required' });
  if (!c.message.trim()) problems.push({ field: 'message', code: 'field_required' });
  if (!c.startsOn) problems.push({ field: 'startsOn', code: 'field_required' });
  if (!c.endsOn) problems.push({ field: 'endsOn', code: 'field_required' });
  if (c.startsOn && c.endsOn && c.endsOn < c.startsOn) problems.push({ field: 'endsOn', code: 'field_invalid' });
  if (c.budget === null) problems.push({ field: 'budget', code: 'field_required' });
  return problems;
}

/** The consent purposes a channel needs (consent default: a person must have given each). */
export function purposesOf(channels: readonly string[]): SegmentPurpose[] {
  return (['email', 'whatsapp', 'sms'] as const).filter((purpose) => channels.includes(purpose));
}

export type ApprovalRules = { always: boolean; maxAudience: number | null; maxBudget: string | null };
export const DEFAULT_RULES: ApprovalRules = { always: false, maxAudience: 5000, maxBudget: '100000' };
export type SubmitterLimit = { maxAudience: number | null; maxSpend: string | null };
export type ApprovalReason = { code: string; params?: Record<string, number | string | { amount: string; currency: string }> };

/**
 * M04-04: does this campaign need an approver? The company rules (always, audience over X, budget
 * over Y), the submitter's own role limits (whichever is stricter applies: either one over is
 * enough), and a budget over what is left on its budget line slot.
 */
export function approvalReasons(
  input: { audience: number; budget: string; currency: string; slotRemaining: string | null },
  rules: ApprovalRules,
  limit: SubmitterLimit,
): ApprovalReason[] {
  const money = (amount: string) => ({ amount, currency: input.currency });
  const reasons: ApprovalReason[] = [];
  if (rules.always) reasons.push({ code: 'campaign_rule_always' });
  if (rules.maxAudience !== null && input.audience > rules.maxAudience) reasons.push({ code: 'campaign_audience_over_rule', params: { audience: input.audience, limit: rules.maxAudience } });
  if (rules.maxBudget !== null && compareAmounts(input.budget, rules.maxBudget) > 0) reasons.push({ code: 'campaign_budget_over_rule', params: { budget: money(input.budget), limit: money(rules.maxBudget) } });
  if (limit.maxAudience !== null && input.audience > limit.maxAudience) reasons.push({ code: 'audience_over_limit', params: { audience: input.audience, limit: limit.maxAudience } });
  if (limit.maxSpend !== null && compareAmounts(input.budget, limit.maxSpend) > 0) reasons.push({ code: 'spend_over_limit', params: { spend: money(input.budget), limit: money(limit.maxSpend) } });
  // A line already over-committed by other campaigns has a negative remainder: any budget is over it.
  if (input.slotRemaining !== null && (input.slotRemaining.startsWith('-') || compareAmounts(input.budget, input.slotRemaining) > 0)) reasons.push({ code: 'campaign_over_slot', params: { budget: money(input.budget), remaining: money(input.slotRemaining.startsWith('-') ? '0' : input.slotRemaining) } });
  return reasons;
}

/** Where a cleared campaign starts: running when its first day (company time zone) has come. */
export function clearedStatus(startsOn: string, endsOn: string, today: string): CampaignStatus {
  if (endsOn < today) return 'completed';
  return startsOn <= today ? 'running' : 'scheduled';
}

/** Only the material fields that changed. */
export function materialDiff(before: Partial<Material> | null, after: Material): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of MATERIAL) {
    if (LATER_MATERIAL.includes(key) && before && !Object.hasOwn(before, key)) continue;
    if (JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      b[key] = before?.[key] ?? null;
      a[key] = after[key] ?? null;
    }
  }
  return { before: b, after: a };
}

/** ROI % = (revenue − spend) / spend × 100, 2 decimals, exact. */
export function roiPercent(revenue: string, spent: string): string | null {
  const spend = toUnits(spent);
  if (spend <= 0n) return null;
  const percent = ((toUnits(revenue) - spend) * 100n * 10_000n) / spend;
  return fromUnits((percent / 100n) * 100n);
}

export function subtract(a: string, b: string): string {
  return fromUnits(toUnits(a) - toUnits(b));
}
