// M03-01, M03-02: marketing plans as the API returns them (GET /v1/plans…), and exact money sums
// for the split editor (decimal strings, BigInt; never floats).
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export const METRICS = ['leads', 'mqls', 'sqls', 'won_deals', 'revenue', 'roi', 'custom'] as const;
export type Metric = (typeof METRICS)[number];
export const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export type PlanStatus = 'draft' | 'awaiting_approval' | 'approved' | 'closed' | 'archived';
export type ProgressSource = 'mkt_contacts' | 'mkt_purchases' | 'lead_stages_later' | 'no_spend_yet' | 'no_live_source';

export type Goal = { id?: string; metric: Metric; label: string | null; target: string; targetDate: string; brandId: string | null; channel: Channel | null };
export type Line = { id?: string; slotId?: string; period: string; campaignName: string; campaignId?: string | null; channel: Channel; amount: string };
export type Quarter = { label: string; startsOn: string; endsOn: string };
export type Version = {
  id: string;
  number: number;
  status: 'draft' | 'awaiting_approval' | 'approved' | 'superseded' | 'rejected' | 'withdrawn';
  total: string;
  taxNote: string;
  reason: string | null;
  inboxRequestId: string | null;
  /** Sent back or rejected in the Inbox: who, when and their note. */
  returned: { event: 'sent_back' | 'rejected'; by: string; at: string; comment: string | null } | null;
  goals: Goal[];
  lines: Line[];
  allocated: string;
  remaining: string;
  reconciled: boolean;
};
export type PlanSummary = {
  id: string;
  name: string;
  brandId: string | null;
  brandName: string | null;
  periodType: 'year' | 'quarter' | 'custom';
  startsOn: string;
  endsOn: string;
  status: PlanStatus;
  locked: boolean;
  currency: string;
  owner: { id: string; name: string };
  sample: boolean;
  updatedAt: string;
  total: string;
  allocated: string;
};
export type Progress = { goalId: string; value: string | null; percent: number | null; source: ProgressSource };
export type Plan = Omit<PlanSummary, 'total' | 'allocated'> & {
  quarters: Quarter[];
  taxLabel: string;
  numberFormat: 'lakh' | 'international';
  version: Version;
  pending: Version | null;
  editing: 'current' | 'pending' | null;
  progress: Progress[];
  /** MF-1: lines the open change request removes while spend is tagged to them. */
  removedLinesWithSpend?: { slotId: string; label: string; committed: string; actual: string; spent: string }[];
  can: { edit: boolean; editBudget: boolean; submit: boolean; requestChange: boolean; discardChange: boolean; close: boolean; archive: boolean };
};
export type HistoryItem = { id: string; version: number | null; event: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; actor: { id: string; name: string } | null; comment?: string | null; occurredAt: string };
export type Hierarchy = {
  company: { name: string; currency: string };
  brand: { id: string; name: string } | null;
  plan: { id: string; name: string; status: PlanStatus; startsOn: string; endsOn: string; total: string; currency: string };
  goals: (Goal & { progress: Progress | null })[];
  budget: { total: string; allocated: string; remaining: string; quarters: (Quarter & { amount: string; lines: (Line & { campaign: { id: string; name: string } | null; campaigns?: { id: string; name: string; status: string }[] })[] })[] };
};

export const STATUS_TONE: Record<PlanStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warning', approved: 'success', closed: 'info', archived: 'neutral' };
/** API codes (awaiting_approval) as message key parts (awaitingApproval). */
export const keyPart = (code: string) => code.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase());
export const statusKey = (status: string) => `planning.status.${keyPart(status)}` as MessageKey;
export const metricKey = (metric: string) => `planning.metric.${keyPart(metric)}` as MessageKey;
export const channelKey = (channel: string) => `planning.channel.${channel}` as MessageKey;
export const sourceKey = (source: string) => `planning.source.${keyPart(source)}` as MessageKey;
export const COUNT_METRICS: readonly Metric[] = ['leads', 'mqls', 'sqls', 'won_deals'];

const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;
/** Whether a typed amount is valid money (up to 2 decimals). */
export const isMoney = (value: string) => AMOUNT.test(value.trim());

function units(amount: string): bigint {
  const text = amount.trim();
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole || '0') * 100n + BigInt((fraction + '00').slice(0, 2));
  return negative ? -value : value;
}
function fromUnits(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const cents = abs % 100n;
  const text = cents ? `${abs / 100n}.${cents.toString().padStart(2, '0')}` : `${abs / 100n}`;
  return negative ? `-${text}` : text;
}

/** Exact sum of amounts (invalid entries count as 0). */
export function sum(amounts: readonly string[]): string {
  return fromUnits(amounts.reduce((total, amount) => total + (isMoney(amount) ? units(amount) : 0n), 0n));
}
/** total − allocated, exact (may be negative). */
export function remainingOf(total: string, lines: readonly { amount: string }[]): string {
  return fromUnits((isMoney(total) ? units(total) : 0n) - units(sum(lines.map((line) => line.amount))));
}
/**
 * Scales every line in proportion so they add up exactly to the total (whole rupees; what is left
 * over after rounding goes on the largest line). Unchanged when the total or the lines are empty.
 */
export function fitToTotal<T extends { amount: string }>(total: string, lines: readonly T[]): T[] {
  if (!isMoney(total)) return [...lines];
  const target = units(total);
  const amounts = lines.map((line) => (isMoney(line.amount) ? units(line.amount) : 0n));
  const allocated = amounts.reduce((a, b) => a + b, 0n);
  if (allocated === 0n) return [...lines];
  const scaled = amounts.map((amount) => ((amount * target) / allocated / 100n) * 100n);
  const left = target - scaled.reduce((a, b) => a + b, 0n);
  let largest = 0;
  scaled.forEach((amount, index) => {
    if (amount > scaled[largest]!) largest = index;
  });
  scaled[largest] = scaled[largest]! + left;
  return lines.map((line, index) => ({ ...line, amount: fromUnits(scaled[index]!) }));
}
export const isZero = (amount: string) => units(amount) === 0n;
export const isNegative = (amount: string) => units(amount) < 0n;
export const negate = (amount: string) => fromUnits(-units(amount));
