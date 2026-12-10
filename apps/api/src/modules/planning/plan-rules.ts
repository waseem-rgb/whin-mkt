// M03-01, M03-02: the plan's pure rules (no database): fiscal periods from the company's fiscal
// year start (country pack default), goal targets, budget lines and the exact reconciliation of
// lines to the plan total (decimal strings, BigInt, never floats).
import type { FieldProblem } from '../../errors/api-error.js';
import { isAmount, normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { isUuid } from '../contacts/contact-input.js';

export const PERIOD_TYPES = ['year', 'quarter', 'custom'] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];
export const METRICS = ['leads', 'mqls', 'sqls', 'won_deals', 'revenue', 'roi', 'custom'] as const;
export type GoalMetric = (typeof METRICS)[number];
export const COUNT_METRICS: readonly GoalMetric[] = ['leads', 'mqls', 'sqls', 'won_deals'];
export const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const MAX_GOALS = 20;
export const MAX_LINES = 200;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (date: Date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
/** The first day of a month (month may run past 12 or below 1). */
const monthStart = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1));
const dayBefore = (date: Date) => new Date(date.getTime() - 86_400_000);

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && iso(parsed) === value;
}

export type Period = { startsOn: string; endsOn: string };
export type Quarter = Period & { label: string; fiscalYear: number };

/** The fiscal year containing `date` ("FY" is named by the calendar year it starts in). */
export function fiscalYearOf(date: string, startMonth: number): Period & { startYear: number } {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const startYear = month >= startMonth ? year : year - 1;
  const start = monthStart(startYear, startMonth);
  return { startYear, startsOn: iso(start), endsOn: iso(dayBefore(monthStart(startYear + 1, startMonth))) };
}

/** The fiscal quarter containing `date`: Q1 starts on the fiscal year's first day. */
export function quarterOf(date: string, startMonth: number): Quarter {
  const year = fiscalYearOf(date, startMonth);
  const [y, m] = date.split('-').map(Number) as [number, number];
  const monthsIn = (y * 12 + m) - (year.startYear * 12 + startMonth);
  const index = Math.floor(monthsIn / 3);
  const start = monthStart(year.startYear, startMonth + index * 3);
  const end = dayBefore(monthStart(year.startYear, startMonth + index * 3 + 3));
  return { label: `Q${index + 1}`, fiscalYear: year.startYear, startsOn: iso(start), endsOn: iso(end) };
}

/** The fiscal quarters a period overlaps, in order ("Q3", "Q4"). */
export function quartersOf(period: Period, startMonth: number): Quarter[] {
  const quarters: Quarter[] = [];
  let cursor = period.startsOn;
  while (cursor <= period.endsOn && quarters.length < 12) {
    const quarter = quarterOf(cursor, startMonth);
    if (!quarters.some((item) => item.label === quarter.label)) quarters.push(quarter);
    cursor = iso(new Date(new Date(`${quarter.endsOn}T00:00:00Z`).getTime() + 86_400_000));
  }
  return quarters;
}

/** A new plan's suggested period: this fiscal year or this fiscal quarter (custom: the quarter). */
export function defaultPeriod(type: PeriodType, today: string, startMonth: number): Period {
  if (type === 'year') {
    const { startsOn, endsOn } = fiscalYearOf(today, startMonth);
    return { startsOn, endsOn };
  }
  const { startsOn, endsOn } = quarterOf(today, startMonth);
  return { startsOn, endsOn };
}

/**
 * M03-05: the period "Draft a plan with AI" suggests: the next fiscal quarter, or the fiscal year
 * that quarter starts in. Shown on the page before drafting (same rule as the Strategist).
 */
export function draftPeriod(type: 'quarter' | 'year', today: string, startMonth: number): Period {
  const thisQuarter = quarterOf(today, startMonth);
  const next = quarterOf(iso(new Date(Date.parse(`${thisQuarter.endsOn}T00:00:00Z`) + 86_400_000)), startMonth);
  return type === 'year' ? defaultPeriod('year', next.startsOn, startMonth) : { startsOn: next.startsOn, endsOn: next.endsOn };
}

/** Whether the dates match the period type: a whole fiscal year, a whole fiscal quarter, or any range up to two years. */
export function periodFits(type: PeriodType, period: Period, startMonth: number): boolean {
  if (period.endsOn < period.startsOn) return false;
  if (type === 'year') {
    const year = fiscalYearOf(period.startsOn, startMonth);
    return year.startsOn === period.startsOn && year.endsOn === period.endsOn;
  }
  if (type === 'quarter') {
    const quarter = quarterOf(period.startsOn, startMonth);
    return quarter.startsOn === period.startsOn && quarter.endsOn === period.endsOn;
  }
  const days = (Date.parse(`${period.endsOn}T00:00:00Z`) - Date.parse(`${period.startsOn}T00:00:00Z`)) / 86_400_000;
  return days <= 731;
}

/** Money in the plan: up to 2 decimals (INR and AED both use 2). */
export function isMoney(value: unknown): value is string {
  return isAmount(value) && !/\.\d{3,}$/.test(value);
}

export function sumAmounts(amounts: readonly string[]): string {
  return fromUnits(amounts.reduce((total, amount) => total + toUnits(amount), 0n));
}

/** Units (ten-thousandths, possibly negative) back to a decimal string. */
export function fromUnits(units: bigint): string {
  const negative = units < 0n;
  const text = normaliseAmount(fromPositive(negative ? -units : units));
  return negative && text !== '0' ? `-${text}` : text;
}
function fromPositive(units: bigint): string {
  const whole = units / 10_000n;
  const fraction = (units % 10_000n).toString().padStart(4, '0');
  return `${whole}.${fraction}`;
}

/** M03-02: whether the lines add up to exactly the total; remaining = total − allocated (signed). */
export function reconcile(total: string, lines: readonly { amount: string }[]): { allocated: string; remaining: string; reconciled: boolean } {
  const allocated = lines.reduce((sum, line) => sum + toUnits(line.amount), 0n);
  const remaining = toUnits(total) - allocated;
  return { allocated: fromUnits(allocated), remaining: fromUnits(remaining), reconciled: remaining === 0n };
}

/** Whole percent of value against target, floored (0 when the target is 0). */
export function percentOf(value: string, target: string): number {
  const negative = value.startsWith('-');
  const units = toUnits(negative ? value.slice(1) : value) * (negative ? -1n : 1n);
  const goal = toUnits(target);
  if (goal === 0n) return 0;
  return Number((units * 100n) / goal);
}

/** "1200000" → "12,00,000" (lakh) or "1,200,000" (international), with 2 decimals when not whole. */
export function groupAmount(amount: string, numberFormat: string): string {
  const negative = amount.startsWith('-');
  const [whole = '0', fraction] = (negative ? amount.slice(1) : amount).split('.');
  const grouped = new Intl.NumberFormat(numberFormat === 'lakh' ? 'en-IN' : 'en-US', { numberingSystem: 'latn' }).format(BigInt(whole));
  return `${negative ? '-' : ''}${grouped}${fraction ? `.${fraction.padEnd(2, '0').slice(0, 2)}` : ''}`;
}

export type GoalInput = { metric: GoalMetric; label: string | null; target: string; targetDate: string; brandId: string | null; channel: Channel | null };
/** slotId (M03-04): the line's stable identity across versions; null = a new line. */
export type LineInput = { period: string; campaignName: string; campaignId: string | null; channel: Channel; amount: string; slotId?: string | null };

const PERCENT = /^\d{1,6}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,12}$/;

/** A goal's target: counts are whole numbers, revenue an amount, ROI a percentage. */
export function targetOk(metric: GoalMetric, target: unknown): target is string {
  if (typeof target !== 'string') return false;
  if (COUNT_METRICS.includes(metric)) return WHOLE.test(target);
  if (metric === 'revenue') return isMoney(target);
  if (metric === 'roi') return PERCENT.test(target);
  return isAmount(target);
}

/** Checks the goals (targets as strings; numbers are accepted for counts). Problems use goals.<n>.<field>. */
export function readGoals(value: unknown, period: Period, problems: FieldProblem[]): GoalInput[] {
  if (!Array.isArray(value) || value.length > MAX_GOALS) {
    problems.push({ field: 'goals', code: 'field_invalid' });
    return [];
  }
  return value.map((raw, index) => {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const at = (field: string) => `goals.${index}.${field}`;
    const metric = (METRICS as readonly string[]).includes(item.metric as string) ? (item.metric as GoalMetric) : null;
    if (!metric) problems.push({ field: at('metric'), code: 'invalid_choice' });
    const target = typeof item.target === 'number' && Number.isSafeInteger(item.target) && item.target >= 0 ? String(item.target) : item.target;
    if (metric && !targetOk(metric, target)) problems.push({ field: at('target'), code: 'field_invalid' });
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 120) : null;
    if (metric === 'custom' && !label) problems.push({ field: at('label'), code: 'field_required' });
    const targetDate = item.targetDate === undefined || item.targetDate === null ? period.endsOn : item.targetDate;
    if (!isDate(targetDate) || targetDate < period.startsOn || targetDate > period.endsOn) problems.push({ field: at('targetDate'), code: 'plan_date_outside' });
    const brandId = item.brandId ?? null;
    if (brandId !== null && !isUuid(brandId)) problems.push({ field: at('brandId'), code: 'invalid_choice' });
    const channel = item.channel ?? null;
    if (channel !== null && !(CHANNELS as readonly string[]).includes(channel as string)) problems.push({ field: at('channel'), code: 'invalid_choice' });
    return {
      metric: metric ?? 'custom',
      label: metric === 'custom' ? label : null,
      target: typeof target === 'string' ? target : '0',
      targetDate: targetDate as string,
      brandId: brandId as string | null,
      channel: channel as Channel | null,
    };
  });
}

/** Checks the budget lines: the period must be one of the plan's quarters. */
export function readLines(value: unknown, periods: readonly string[], problems: FieldProblem[]): LineInput[] {
  if (!Array.isArray(value) || value.length > MAX_LINES) {
    problems.push({ field: 'lines', code: 'field_invalid' });
    return [];
  }
  return value.map((raw, index) => {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const at = (field: string) => `lines.${index}.${field}`;
    if (typeof item.period !== 'string' || !periods.includes(item.period)) problems.push({ field: at('period'), code: 'invalid_choice' });
    const campaignName = typeof item.campaignName === 'string' ? item.campaignName.trim() : '';
    if (!campaignName || campaignName.length > 120) problems.push({ field: at('campaignName'), code: campaignName ? 'field_invalid' : 'field_required' });
    if (!(CHANNELS as readonly string[]).includes(item.channel as string)) problems.push({ field: at('channel'), code: 'invalid_choice' });
    if (!isMoney(item.amount)) problems.push({ field: at('amount'), code: 'field_invalid' });
    const campaignId = item.campaignId ?? null;
    if (campaignId !== null && !isUuid(campaignId)) problems.push({ field: at('campaignId'), code: 'field_invalid' });
    return {
      period: String(item.period ?? ''),
      campaignName,
      campaignId: campaignId as string | null,
      channel: item.channel as Channel,
      amount: isMoney(item.amount) ? normaliseAmount(item.amount) : '0',
      slotId: isUuid(item.slotId) ? item.slotId : null,
    };
  });
}
