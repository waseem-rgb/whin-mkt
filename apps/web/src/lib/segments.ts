// M01-06: the list / segment shapes the API answers, the rule document (version 1,
// docs/integrations/segments.md) and what the builder offers per field.
import type { GridColumn } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import type { Locale } from '@/i18n/locale-basics';
import type { CustomField, Purpose } from './contacts';

export type SegmentKind = 'list' | 'segment';

export type FieldCondition = { type: 'field'; field: string; operator: string; value?: RuleValue };
export type CustomCondition = { type: 'custom'; key: string; operator: string; value?: RuleValue };
export type EventCondition = {
  type: 'event';
  event: string;
  channel?: string;
  did: boolean;
  atLeast?: number;
  lastDays?: number;
  from?: string;
  to?: string;
  amountAtLeast?: string;
  /** M21-06: real-time parts. */
  lastMinutes?: number;
  pathStartsWith?: string;
  name?: string;
  property?: { key: string; value: string | number | boolean };
};
export type ConsentCondition = { type: 'consent'; purpose: Purpose; status: 'given' | 'withdrawn' | 'objected' | 'none' };
export type MemberCondition = { type: 'member'; of: string; member: boolean };
/** M16-03: a survey answer (the latest NPS / CSAT category, or an answer to a question). */
export type SurveyCondition = { type: 'survey'; did: boolean; survey?: string; category?: ('promoter' | 'passive' | 'detractor')[]; question?: string; answer?: string; lastDays?: number };
/** M17-03: a predicted score's band or range (only people with profiling consent ever match). */
export type ScoreCondition = { type: 'score'; model: 'conversion' | 'churn'; band?: ('high' | 'medium' | 'low')[]; atLeast?: number; atMost?: number };
/** M21-05: the person's B2B account (score, industry, size, committee role), or not in one. */
export type AccountCondition = { type: 'account'; inAccount?: boolean; scoreAtLeast?: number; scoreAtMost?: number; industry?: string[]; size?: string[]; role?: string[] };
/** M24-07: an M24 prediction (only people with profiling consent ever match). */
export type PredictionMeasure = 'clv' | 'p_alive' | 'next_purchase' | 'discount' | 'best_channel' | 'affinity';
export type PredictionCondition = { type: 'prediction'; measure: PredictionMeasure; band?: ('top' | 'middle' | 'low' | 'high' | 'medium')[]; atLeast?: number; atMost?: number; withinDays?: number; overdue?: true; channel?: ('email' | 'whatsapp' | 'sms' | 'push')[]; product?: string };
export type Condition = FieldCondition | CustomCondition | EventCondition | ConsentCondition | MemberCondition | SurveyCondition | ScoreCondition | AccountCondition | PredictionCondition;
export type RuleValue = string | number | string[] | { from: string; to: string };
export type RuleGroup = { op: 'and' | 'or'; rules: (RuleGroup | Condition)[] };
export type RuleDocument = { version: 1; root: RuleGroup };

export type Segment = {
  id: string;
  kind: SegmentKind;
  name: string;
  description: string | null;
  brandId: string | null;
  rules: RuleDocument | null;
  marketableFor: Purpose[];
  includeNonConsented: boolean;
  status: 'active' | 'archived';
  memberCount: number;
  excludedCount: number;
  refreshedAt: string | null;
  sample: boolean;
  /** M21-06: a minute window makes the segment real-time. */
  realtime?: boolean;
  createdAt: string;
  updatedAt: string;
};

/** M21-06: GET /v1/segments/{id}/realtime. */
export type RealtimeStats = {
  members: number;
  joinedLastHour: number;
  leftLastHour: number;
  latency: { p50: number | null; p95: number | null; joins: number };
  checkedAt: string;
};
export const REALTIME_MAX_MINUTES = 1440;
export const PAGE_EVENTS: readonly string[] = ['page_view', 'page_visit'];

export type Preview = {
  matched: number;
  count: number;
  excluded: number;
  marketableFor: Purpose[];
  includeNonConsented: boolean;
  sample: { id: string | null; displayName: string; email: string | null; city: string | null }[];
  tookMs: number;
};

export const isGroup = (rule: RuleGroup | Condition): rule is RuleGroup => 'op' in rule;
export const MAX_DEPTH = 3;
export const MAX_CONDITIONS = 50;

/** How a value is picked: one text, a list of codes, a date, a number of days… */
export type ValueKind = 'text' | 'texts' | 'countries' | 'languages' | 'owners' | 'brands' | 'tags' | 'date' | 'number' | 'select';

export type FieldSpec = { id: string; kind: 'text' | 'codes' | 'language' | 'owner' | 'brand' | 'tags' | 'date' };

export const CONTACT_FIELDS: FieldSpec[] = [
  { id: 'name', kind: 'text' },
  { id: 'email_domain', kind: 'text' },
  { id: 'city', kind: 'text' },
  { id: 'country', kind: 'codes' },
  { id: 'phone_country', kind: 'codes' },
  { id: 'language', kind: 'language' },
  { id: 'company', kind: 'text' },
  { id: 'source', kind: 'text' },
  { id: 'owner', kind: 'owner' },
  { id: 'tags', kind: 'tags' },
  { id: 'brand', kind: 'brand' },
  { id: 'created_at', kind: 'date' },
  { id: 'updated_at', kind: 'date' },
];

const TEXT_OPS = ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'];
const DATE_OPS = ['within_last_days', 'more_than_days_ago', 'before', 'after', 'between'];

/** The operators the builder offers per field kind (the API accepts the same, and a few more). */
export const OPERATORS_OF: Record<FieldSpec['kind'] | 'custom_text' | 'custom_number' | 'custom_date' | 'custom_select', string[]> = {
  text: TEXT_OPS,
  codes: ['in', 'not_in', 'is_empty', 'is_not_empty'],
  language: ['in', 'not_in'],
  owner: ['in', 'not_in', 'is_empty', 'is_not_empty'],
  brand: ['in', 'not_in'],
  tags: ['has_any', 'has_all', 'has_none'],
  date: DATE_OPS,
  custom_text: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
  custom_number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is_empty', 'is_not_empty'],
  custom_date: [...DATE_OPS, 'is_empty', 'is_not_empty'],
  custom_select: ['in', 'not_in', 'is_empty', 'is_not_empty'],
};

/** Event types people pick in the builder (the API takes any code). */
export const RULE_EVENTS = ['purchase', 'message_opened', 'message_clicked', 'message_sent', 'page_visit', 'page_view', 'site_event', 'form_submitted'] as const;
export const RULE_CHANNELS = ['email', 'whatsapp', 'sms'] as const;

export const operatorKey = (operator: string) => `segments.op.${operator.replaceAll('_', '-')}` as MessageKey;
export const fieldKey = (field: string) => `segments.field.${field.replaceAll('_', '-')}` as MessageKey;
export const eventTypeKey = (event: string) => `segments.event.${event.replaceAll('_', '-')}` as MessageKey;

export function kindOfCondition(condition: FieldCondition | CustomCondition, fields: CustomField[]): keyof typeof OPERATORS_OF {
  if (condition.type === 'field') return CONTACT_FIELDS.find((field) => field.id === condition.field)?.kind ?? 'text';
  const type = fields.find((field) => field.key === condition.key)?.type ?? 'text';
  return `custom_${type}` as keyof typeof OPERATORS_OF;
}

/** The value an operator starts with when chosen (empty operators take none). */
export function defaultValue(kind: keyof typeof OPERATORS_OF, operator: string): RuleValue | undefined {
  if (operator === 'is_empty' || operator === 'is_not_empty') return undefined;
  if (operator === 'within_last_days' || operator === 'more_than_days_ago') return 30;
  if (operator === 'between') return { from: '', to: '' };
  if (operator === 'before' || operator === 'after') return '';
  if (['in', 'not_in', 'has_any', 'has_all', 'has_none'].includes(operator)) return [];
  if (kind === 'custom_number') return 0;
  return '';
}

export const newCondition = (): Condition => ({ type: 'field', field: 'city', operator: 'equals', value: '' });
export const emptyRules = (): RuleDocument => ({ version: 1, root: { op: 'and', rules: [newCondition()] } });

export function countConditions(group: RuleGroup): number {
  return group.rules.reduce((sum, rule) => sum + (isGroup(rule) ? countConditions(rule) : 1), 0);
}

/** Lists of text in a box: "Dubai, Sharjah" ⇄ ["Dubai", "Sharjah"]. */
export const splitList = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export const segmentsHref = (kind: SegmentKind) => (kind === 'segment' ? '/audience/segments' : '/audience/lists');

/** "Email, WhatsApp" in the reader's language. */
export const listOf = (locale: Locale, items: string[]) => new Intl.ListFormat(locale, { style: 'short', type: 'conjunction' }).format(items);

/** A typed grid column (keeps literal types inside conditional spreads). */
export const gridColumn = <Row,>(column: GridColumn<Row>): GridColumn<Row> => column;
