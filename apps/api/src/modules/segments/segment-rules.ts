// M01-06: the segment rule document (version 1), its JSON Schema, the checks the schema cannot
// express, and the compiler that turns a checked document into ONE parameterised SQL condition over
// `contacts.contacts c`. User values only ever travel as query parameters ($n), never in the text.
// docs/integrations/segments.md describes the format with examples (M01-07's Audience agent writes it).
import { COMMITTEE_ROLES, type CommitteeRole, SIZE_BANDS, type SizeBand } from '../cdp/account-rules.js';
import { Ajv, type ErrorObject } from 'ajv';
import { type CountryCode, getCountryCallingCode, isSupportedCountry } from 'libphonenumber-js';
import type { FieldProblem } from '../../errors/api-error.js';
import type { CustomFieldType } from '../contacts/contact-input.js';

export const RULES_VERSION = 1;
export const MAX_DEPTH = 3;
export const MAX_CONDITIONS = 50;

export const TEXT_FIELDS = ['name', 'email_domain', 'city', 'company', 'source'] as const;
export const CODE_FIELDS = ['country', 'phone_country'] as const;
export const DATE_FIELDS = ['created_at', 'updated_at'] as const;
export const FIELDS = [...TEXT_FIELDS, ...CODE_FIELDS, 'language', 'owner', 'brand', 'tags', ...DATE_FIELDS] as const;
export type FieldName = (typeof FIELDS)[number];

export const TEXT_OPERATORS = ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'is_empty', 'is_not_empty'] as const;
export const LIST_OPERATORS = ['in', 'not_in', 'is_empty', 'is_not_empty'] as const;
export const TAG_OPERATORS = ['has_any', 'has_all', 'has_none'] as const;
export const DATE_OPERATORS = ['before', 'after', 'between', 'within_last_days', 'more_than_days_ago', 'is_empty', 'is_not_empty'] as const;
export const NUMBER_OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is_empty', 'is_not_empty'] as const;
export const OPERATORS = [...new Set([...TEXT_OPERATORS, ...TAG_OPERATORS, ...DATE_OPERATORS, ...NUMBER_OPERATORS])];

export const SEGMENT_PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
export type SegmentPurpose = (typeof SEGMENT_PURPOSES)[number];
export const CONSENT_RULE_STATES = ['given', 'withdrawn', 'objected', 'none'] as const;

/** Which operators each contact field takes. */
export const FIELD_OPERATORS: Record<FieldName, readonly string[]> = {
  name: TEXT_OPERATORS,
  email_domain: TEXT_OPERATORS,
  city: TEXT_OPERATORS,
  company: TEXT_OPERATORS,
  source: TEXT_OPERATORS,
  country: LIST_OPERATORS,
  phone_country: LIST_OPERATORS,
  language: ['in', 'not_in'],
  owner: LIST_OPERATORS,
  brand: ['in', 'not_in'],
  tags: TAG_OPERATORS,
  created_at: DATE_OPERATORS.filter((op) => !op.startsWith('is_')),
  updated_at: DATE_OPERATORS.filter((op) => !op.startsWith('is_')),
};

/** Which operators each custom field type takes. */
export const CUSTOM_OPERATORS: Record<CustomFieldType, readonly string[]> = {
  text: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
  number: NUMBER_OPERATORS,
  date: DATE_OPERATORS,
  select: LIST_OPERATORS,
};

type Value = string | number | string[] | { from: string; to: string } | undefined;
export type FieldCondition = { type: 'field'; field: FieldName; operator: string; value?: Value };
export type CustomCondition = { type: 'custom'; key: string; operator: string; value?: Value };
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
  /** M21-06: a minute window (1–1,440): the segment becomes real-time. Not with lastDays / from / to. */
  lastMinutes?: number;
  /** M21-06: page views (page_view, page_visit) whose path starts with this (lower case, "/…"). */
  pathStartsWith?: string;
  /** M21-06: website / app / Events API events (site_event) with this name. */
  name?: string;
  /** M21-06: a property of the event (props.key) equals the value (compared as text). */
  property?: { key: string; value: string | number | boolean };
};
/** M21-06: the timeline types a path / name / property refers to. */
export const PAGE_EVENTS = ['page_view', 'page_visit'] as const;
export const REALTIME_MAX_MINUTES = 1440;
export type ConsentCondition = { type: 'consent'; purpose: SegmentPurpose; status: (typeof CONSENT_RULE_STATES)[number] };
export type MemberCondition = { type: 'member'; of: string; member: boolean };
/**
 * M16-03: a survey answer. With `category`: the contact's LATEST scored answer (NPS / CSAT) is one
 * of them; with `question` + `answer`: an answer to that question equals the value (or a multiple
 * choice includes it); neither: answered at all. Optionally one survey and the last N days.
 */
export const SURVEY_CATEGORIES = ['promoter', 'passive', 'detractor'] as const;
export type SurveyCondition = { type: 'survey'; did: boolean; survey?: string; category?: (typeof SURVEY_CATEGORIES)[number][]; question?: string; answer?: string; lastDays?: number };
/**
 * M17-03: a predicted score (WD-221, WD-222). The contact's latest conversion or churn score is in
 * one of the bands, or at least / at most a number (0–100). Only contacts whose profiling consent
 * is given ever match (scores exist only for them, and the condition checks the consent again).
 */
export const SCORE_MODELS = ['conversion', 'churn'] as const;
export const SCORE_BANDS = ['high', 'medium', 'low'] as const;
export type ScoreCondition = { type: 'score'; model: (typeof SCORE_MODELS)[number]; band?: (typeof SCORE_BANDS)[number][]; atLeast?: number; atMost?: number };
/**
 * M24-07: a prediction of the M24 models (WD-279), only for people with profiling consent:
 * lifetime value band or 12-month amount range, chance still active (percent), next purchase due
 * within N days or overdue, discount sensitivity band, best channel, or likely to want a product.
 */
export const PREDICTION_MEASURES = ['clv', 'p_alive', 'next_purchase', 'discount', 'best_channel', 'affinity'] as const;
export const PREDICTION_BANDS = ['top', 'middle', 'low', 'high', 'medium'] as const;
export const PREDICTION_CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type PredictionCondition = {
  type: 'prediction';
  measure: (typeof PREDICTION_MEASURES)[number];
  band?: (typeof PREDICTION_BANDS)[number][];
  atLeast?: number;
  atMost?: number;
  withinDays?: number;
  overdue?: boolean;
  channel?: (typeof PREDICTION_CHANNELS)[number][];
  product?: string;
};
/**
 * M21-05: the person's B2B account. In an account (or not, with `inAccount: false`), optionally with
 * the account's score range, industries, size bands and the person's buying-committee roles.
 */
export type AccountCondition = { type: 'account'; inAccount?: boolean; scoreAtLeast?: number; scoreAtMost?: number; industry?: string[]; size?: SizeBand[]; role?: CommitteeRole[] };
export type Condition = FieldCondition | CustomCondition | EventCondition | ConsentCondition | MemberCondition | SurveyCondition | ScoreCondition | AccountCondition | PredictionCondition;
export type RuleGroup = { op: 'and' | 'or'; rules: (RuleGroup | Condition)[] };
export type RuleDocument = { version: 1; root: RuleGroup };

const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const UUID = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const scalar = { oneOf: [{ type: 'string', maxLength: 200 }, { type: 'number' }] };

/** The JSON Schema of a rule document (served at GET /v1/segments/schema). */
export const RULES_SCHEMA = {
  $id: 'https://whin-mkt.local/schemas/segment-rules-v1.json',
  title: 'WHIN-MKT segment rules, version 1',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'root'],
  properties: { version: { const: 1 }, root: { $ref: '#/$defs/group' } },
  $defs: {
    group: {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'rules'],
      properties: {
        op: { enum: ['and', 'or'] },
        rules: { type: 'array', minItems: 1, maxItems: MAX_CONDITIONS, items: { oneOf: [{ $ref: '#/$defs/group' }, { $ref: '#/$defs/condition' }] } },
      },
    },
    condition: {
      type: 'object',
      required: ['type'],
      properties: { type: { enum: ['field', 'custom', 'event', 'consent', 'member', 'survey', 'score', 'account', 'prediction'] } },
      allOf: [
        {
          if: { properties: { type: { const: 'field' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'field', 'operator'],
            properties: { type: true, field: { enum: FIELDS }, operator: { enum: OPERATORS }, value: { $ref: '#/$defs/value' } },
          },
        },
        {
          if: { properties: { type: { const: 'custom' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'key', 'operator'],
            properties: { type: true, key: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' }, operator: { enum: OPERATORS }, value: { $ref: '#/$defs/value' } },
          },
        },
        {
          if: { properties: { type: { const: 'event' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'event', 'did'],
            properties: {
              type: true,
              event: { type: 'string', pattern: '^[a-z][a-z_]{0,39}$' },
              channel: { type: 'string', pattern: '^[a-z][a-z_]{0,19}$' },
              did: { type: 'boolean' },
              atLeast: { type: 'integer', minimum: 1, maximum: 10000 },
              lastDays: { type: 'integer', minimum: 1, maximum: 3650 },
              from: { type: 'string', pattern: DATE },
              to: { type: 'string', pattern: DATE },
              amountAtLeast: { type: 'string', pattern: '^\\d{1,14}(\\.\\d{1,4})?$' },
              lastMinutes: { type: 'integer', minimum: 1, maximum: REALTIME_MAX_MINUTES },
              pathStartsWith: { type: 'string', pattern: '^/[^\\s]{0,199}$' },
              name: { type: 'string', minLength: 1, maxLength: 80 },
              property: {
                type: 'object',
                additionalProperties: false,
                required: ['key', 'value'],
                properties: { key: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_.-]{0,39}$' }, value: { oneOf: [{ type: 'string', maxLength: 200 }, { type: 'number' }, { type: 'boolean' }] } },
              },
            },
          },
        },
        {
          if: { properties: { type: { const: 'consent' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'purpose', 'status'],
            properties: { type: true, purpose: { enum: SEGMENT_PURPOSES }, status: { enum: CONSENT_RULE_STATES } },
          },
        },
        {
          if: { properties: { type: { const: 'member' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'of', 'member'],
            properties: { type: true, of: { type: 'string', pattern: UUID }, member: { type: 'boolean' } },
          },
        },
        {
          if: { properties: { type: { const: 'survey' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'did'],
            properties: {
              type: true,
              did: { type: 'boolean' },
              survey: { type: 'string', pattern: UUID },
              category: { type: 'array', minItems: 1, maxItems: 3, items: { enum: SURVEY_CATEGORIES } },
              question: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' },
              answer: { type: 'string', minLength: 1, maxLength: 200 },
              lastDays: { type: 'integer', minimum: 1, maximum: 3650 },
            },
          },
        },
        {
          if: { properties: { type: { const: 'account' } } },
          then: {
            additionalProperties: false,
            required: ['type'],
            properties: {
              type: true,
              inAccount: { type: 'boolean' },
              scoreAtLeast: { type: 'integer', minimum: 0, maximum: 100 },
              scoreAtMost: { type: 'integer', minimum: 0, maximum: 100 },
              industry: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 80 } },
              size: { type: 'array', minItems: 1, maxItems: SIZE_BANDS.length, items: { enum: SIZE_BANDS } },
              role: { type: 'array', minItems: 1, maxItems: COMMITTEE_ROLES.length, items: { enum: COMMITTEE_ROLES } },
            },
          },
        },
        {
          if: { properties: { type: { const: 'prediction' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'measure'],
            properties: {
              type: true,
              measure: { enum: PREDICTION_MEASURES },
              band: { type: 'array', minItems: 1, maxItems: 3, items: { enum: PREDICTION_BANDS } },
              atLeast: { type: 'number', minimum: 0, maximum: 1e12 },
              atMost: { type: 'number', minimum: 0, maximum: 1e12 },
              withinDays: { type: 'integer', minimum: 1, maximum: 365 },
              overdue: { const: true },
              channel: { type: 'array', minItems: 1, maxItems: 4, items: { enum: PREDICTION_CHANNELS } },
              product: { type: 'string', minLength: 1, maxLength: 200 },
            },
          },
        },
        {
          if: { properties: { type: { const: 'score' } } },
          then: {
            additionalProperties: false,
            required: ['type', 'model'],
            properties: {
              type: true,
              model: { enum: SCORE_MODELS },
              band: { type: 'array', minItems: 1, maxItems: 3, items: { enum: SCORE_BANDS } },
              atLeast: { type: 'integer', minimum: 0, maximum: 100 },
              atMost: { type: 'integer', minimum: 0, maximum: 100 },
            },
          },
        },
      ],
    },
    value: {
      oneOf: [
        scalar,
        { type: 'array', minItems: 1, maxItems: 100, items: { type: 'string', maxLength: 200 } },
        { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string', pattern: DATE }, to: { type: 'string', pattern: DATE } } },
      ],
    },
  },
} as const;

const ajv = new Ajv({ allErrors: false, strict: false });
const validateShape = ajv.compile(RULES_SCHEMA);

/** What a check needs to know about the company. */
export type RulesContext = {
  customFields: Map<string, CustomFieldType>;
  /** Lists and segments the caller may reference: id → kind (and whether it is still active). */
  references: Map<string, { kind: 'list' | 'segment'; active: boolean }>;
};

const pathOf = (error: ErrorObject) => `rules${error.instancePath.replaceAll('/', '.')}`;
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && new RegExp(DATE).test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const isPositiveInt = (value: unknown, max = 3650): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length <= 200);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 200;

/** Every list / segment a document references (for cycle checks and refresh order). */
export function referencesOf(group: RuleGroup): string[] {
  const out: string[] = [];
  for (const rule of group.rules) {
    if ('op' in rule) out.push(...referencesOf(rule));
    else if (rule.type === 'member') out.push(rule.of.toLowerCase());
  }
  return out;
}

/**
 * M17 fix round: whether a rule tree (checked or not) holds a `score` condition anywhere. A score rule
 * shows who has a high score, so only people with scores:view may preview or save one (WD-222).
 * M24-07: a `prediction` condition counts the same (WD-279).
 */
export function hasScoreRule(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 10) return false;
  const value = node as { type?: unknown; root?: unknown; rules?: unknown };
  if (value.type === 'score' || value.type === 'prediction') return true;
  if (value.root !== undefined && hasScoreRule(value.root, depth + 1)) return true;
  return Array.isArray(value.rules) && value.rules.some((rule) => hasScoreRule(rule, depth + 1));
}

/**
 * Checks a rule document: the schema first, then what the schema cannot say (operator per field,
 * value per operator, depth ≤ 3, ≤ 50 conditions, known custom fields and lists). Returns every
 * problem found (empty: valid).
 */
export function checkRules(rules: unknown, context: RulesContext): FieldProblem[] {
  if (!validateShape(rules)) return (validateShape.errors ?? []).slice(0, 1).map((error) => ({ field: pathOf(error), code: 'field_invalid' }));
  const problems: FieldProblem[] = [];
  let conditions = 0;
  const walk = (group: RuleGroup, depth: number, path: string) => {
    if (depth > MAX_DEPTH) {
      problems.push({ field: path, code: 'segment_too_deep' });
      return;
    }
    group.rules.forEach((rule, index) => {
      const at = `${path}.rules.${index}`;
      if ('op' in rule) return walk(rule, depth + 1, at);
      conditions += 1;
      const problem = checkCondition(rule, context);
      if (problem) problems.push({ field: problem === 'value' ? `${at}.value` : at, code: problem === 'value' ? 'field_invalid' : problem });
    });
  };
  walk((rules as RuleDocument).root, 1, 'rules.root');
  if (conditions > MAX_CONDITIONS) problems.push({ field: 'rules', code: 'segment_too_many_conditions' });
  return problems;
}

type ConditionProblem = 'value' | 'invalid_choice' | 'field_invalid';

export function checkValue(operator: string, value: unknown, kind: 'text' | 'code' | 'language' | 'uuid' | 'tags' | 'date' | 'number' | 'select', options: string[] = []): boolean {
  if (operator === 'is_empty' || operator === 'is_not_empty') return value === undefined;
  if (kind === 'date') {
    if (operator === 'between') return typeof value === 'object' && value !== null && !Array.isArray(value) && isDate((value as { from: string }).from) && isDate((value as { to: string }).to) && (value as { from: string }).from <= (value as { to: string }).to;
    if (operator === 'within_last_days' || operator === 'more_than_days_ago') return isPositiveInt(value);
    return isDate(value);
  }
  if (kind === 'number') return (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && /^-?\d{1,14}(\.\d{1,4})?$/.test(value));
  if (operator === 'in' || operator === 'not_in' || kind === 'tags') {
    if (!isStringList(value)) return false;
    if (kind === 'code') return value.every((item) => /^[A-Z]{2}$/.test(item) && isSupportedCountry(item));
    if (kind === 'language') return value.every((item) => ['en', 'ar', 'hi'].includes(item));
    if (kind === 'uuid') return value.every((item) => new RegExp(UUID).test(item));
    if (kind === 'select') return value.every((item) => options.length === 0 || options.includes(item));
    return value.every((item) => item.trim().length > 0);
  }
  return isText(value);
}

function checkCondition(rule: Condition, context: RulesContext): ConditionProblem | null {
  switch (rule.type) {
    case 'field': {
      if (!FIELD_OPERATORS[rule.field].includes(rule.operator)) return 'invalid_choice';
      const kind = (TEXT_FIELDS as readonly string[]).includes(rule.field)
        ? 'text'
        : (CODE_FIELDS as readonly string[]).includes(rule.field)
          ? 'code'
          : rule.field === 'language'
            ? 'language'
            : rule.field === 'owner' || rule.field === 'brand'
              ? 'uuid'
              : rule.field === 'tags'
                ? 'tags'
                : 'date';
      return checkValue(rule.operator, rule.value, kind) ? null : 'value';
    }
    case 'custom': {
      const type = context.customFields.get(rule.key);
      if (!type) return 'invalid_choice';
      if (!CUSTOM_OPERATORS[type].includes(rule.operator)) return 'invalid_choice';
      return checkValue(rule.operator, rule.value, type === 'text' ? 'text' : type) ? null : 'value';
    }
    case 'event': {
      if (rule.lastDays !== undefined && (rule.from !== undefined || rule.to !== undefined)) return 'field_invalid';
      // A minute window replaces the day window; a path is for page views, a name for site events.
      if (rule.lastMinutes !== undefined && (rule.lastDays !== undefined || rule.from !== undefined || rule.to !== undefined)) return 'field_invalid';
      if (rule.pathStartsWith !== undefined && !(PAGE_EVENTS as readonly string[]).includes(rule.event)) return 'field_invalid';
      if (rule.name !== undefined && rule.event !== 'site_event') return 'field_invalid';
      if (rule.property !== undefined && rule.event !== 'site_event' && !(PAGE_EVENTS as readonly string[]).includes(rule.event)) return 'field_invalid';
      if ((rule.from !== undefined && !isDate(rule.from)) || (rule.to !== undefined && !isDate(rule.to))) return 'field_invalid';
      if (rule.from && rule.to && rule.from > rule.to) return 'field_invalid';
      return null;
    }
    case 'consent':
      return null;
    case 'member': {
      const target = context.references.get(rule.of.toLowerCase());
      return target?.active ? null : 'invalid_choice';
    }
    case 'survey':
      // A question needs its answer and the other way round.
      return (rule.question === undefined) !== (rule.answer === undefined) ? 'field_invalid' : null;
    case 'account': {
      // "Not in an account" takes no other filter; a range that cannot match is refused.
      const filtered = rule.scoreAtLeast !== undefined || rule.scoreAtMost !== undefined || rule.industry || rule.size || rule.role;
      if (rule.inAccount === false && filtered) return 'field_invalid';
      return rule.scoreAtLeast !== undefined && rule.scoreAtMost !== undefined && rule.scoreAtLeast > rule.scoreAtMost ? 'field_invalid' : null;
    }
    case 'prediction':
      return predictionProblem(rule);
    case 'score':
      // A band or a range; a range that cannot match is refused.
      if (!rule.band && rule.atLeast === undefined && rule.atMost === undefined) return 'field_invalid';
      return rule.atLeast !== undefined && rule.atMost !== undefined && rule.atLeast > rule.atMost ? 'field_invalid' : null;
  }
}

// ------------------------------------------------------------------ compiler

/** Collects parameters; `p(value)` gives its placeholder. */
export class Params {
  readonly values: unknown[];
  constructor(initial: unknown[] = []) {
    this.values = [...initial];
  }
  p(value: unknown, cast = ''): string {
    this.values.push(value);
    return `$${this.values.length}${cast}`;
  }
}

export type CompileContext = {
  /** The company's time zone (dates are days in this zone) and currency (amount sums). */
  timeZone: string;
  currency: string;
  customFields: Map<string, CustomFieldType>;
  references: Map<string, { kind: 'list' | 'segment'; active: boolean }>;
};

const TEXT_COLUMN: Record<(typeof TEXT_FIELDS)[number], string> = {
  name: 'c.display_name',
  email_domain: "split_part(c.email, '@', 2)",
  city: 'c.city',
  company: 'c.company_name',
  source: 'c.source',
};

function textSql(column: string, operator: string, value: Value, params: Params): string {
  const lowered = `lower(${column})`;
  switch (operator) {
    case 'equals':
      return `${lowered} = lower(${params.p(String(value))})`;
    case 'not_equals':
      return `coalesce(${lowered}, '') <> lower(${params.p(String(value))})`;
    case 'contains':
      return `strpos(${lowered}, lower(${params.p(String(value))})) > 0`;
    case 'not_contains':
      return `coalesce(strpos(${lowered}, lower(${params.p(String(value))})), 0) = 0`;
    case 'starts_with': {
      const placeholder = params.p(String(value).toLowerCase());
      return `left(${lowered}, length(${placeholder})) = ${placeholder}`;
    }
    case 'in':
      return `${lowered} = ANY(${params.p((value as string[]).map((item) => item.toLowerCase()), '::text[]')})`;
    case 'not_in':
      return `NOT (coalesce(${lowered}, '') = ANY(${params.p((value as string[]).map((item) => item.toLowerCase()), '::text[]')}))`;
    case 'is_empty':
      return `coalesce(${column}, '') = ''`;
    case 'is_not_empty':
      return `coalesce(${column}, '') <> ''`;
  }
  throw new Error(`Unknown text operator ${operator}`);
}

/** The start of a day in the company's time zone, as a timestamptz expression. */
const dayStart = (dateSql: string, tz: string) => `((${dateSql})::timestamp AT TIME ZONE ${tz})`;
const today = (tz: string) => `(now() AT TIME ZONE ${tz})::date`;

function timestampSql(column: string, operator: string, value: Value, params: Params, tzParam: () => string): string {
  switch (operator) {
    case 'before':
      return `${column} < ${dayStart(params.p(value, '::date'), tzParam())}`;
    case 'after':
      return `${column} >= ${dayStart(`${params.p(value, '::date')} + 1`, tzParam())}`;
    case 'between': {
      const range = value as { from: string; to: string };
      return `(${column} >= ${dayStart(params.p(range.from, '::date'), tzParam())} AND ${column} < ${dayStart(`${params.p(range.to, '::date')} + 1`, tzParam())})`;
    }
    case 'within_last_days':
      return `${column} >= ${dayStart(`${today(tzParam())} - ${params.p(value, '::int')}`, tzParam())}`;
    case 'more_than_days_ago':
      return `${column} < ${dayStart(`${today(tzParam())} - ${params.p(value, '::int')}`, tzParam())}`;
  }
  throw new Error(`Unknown date operator ${operator}`);
}

function customSql(rule: CustomCondition, type: CustomFieldType, params: Params, tzParam: () => string): string {
  const raw = `(c.custom ->> ${params.p(rule.key, "::text")})`;
  if (rule.operator === 'is_empty') return `coalesce(${raw}, '') = ''`;
  if (rule.operator === 'is_not_empty') return `coalesce(${raw}, '') <> ''`;
  if (type === 'text') return textSql(raw, rule.operator, rule.value, params);
  if (type === 'select') {
    const list = params.p(rule.value, '::text[]');
    return rule.operator === 'in' ? `${raw} = ANY(${list})` : `NOT (coalesce(${raw}, '') = ANY(${list}))`;
  }
  if (type === 'number') {
    const number = `(CASE WHEN ${raw} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN ${raw}::numeric END)`;
    const ops: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
    return `${number} ${ops[rule.operator]} ${params.p(String(rule.value), '::numeric')}`;
  }
  // A date field holds a plain day (YYYY-MM-DD): compared as days, today in the company's zone.
  const day = `(CASE WHEN ${raw} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN ${raw}::date END)`;
  switch (rule.operator) {
    case 'before':
      return `${day} < ${params.p(rule.value, '::date')}`;
    case 'after':
      return `${day} > ${params.p(rule.value, '::date')}`;
    case 'between': {
      const range = rule.value as { from: string; to: string };
      return `${day} BETWEEN ${params.p(range.from, '::date')} AND ${params.p(range.to, '::date')}`;
    }
    case 'within_last_days':
      return `${day} BETWEEN ${today(tzParam())} - ${params.p(rule.value, '::int')} AND ${today(tzParam())}`;
    case 'more_than_days_ago':
      return `${day} < ${today(tzParam())} - ${params.p(rule.value, '::int')}`;
  }
  throw new Error(`Unknown custom operator ${rule.operator}`);
}

function eventSql(rule: EventCondition, params: Params, tzParam: () => string, currencyParam: () => string): string {
  const where = [`e.contact_id = c.id`, `e.type = ${params.p(rule.event)}`];
  if (rule.channel) where.push(`e.channel = ${params.p(rule.channel)}`);
  if (rule.lastDays) where.push(`e.occurred_at >= ${dayStart(`${today(tzParam())} - ${params.p(rule.lastDays, '::int')}`, tzParam())}`);
  if (rule.from) where.push(`e.occurred_at >= ${dayStart(params.p(rule.from, '::date'), tzParam())}`);
  if (rule.to) where.push(`e.occurred_at < ${dayStart(`${params.p(rule.to, '::date')} + 1`, tzParam())}`);
  // M21-06: real-time parts (minute window, page path, event name and property).
  if (rule.lastMinutes) where.push(`e.occurred_at >= now() - make_interval(mins => ${params.p(rule.lastMinutes, '::int')})`);
  if (rule.pathStartsWith) {
    const prefix = params.p(rule.pathStartsWith.toLowerCase());
    where.push(`left(lower(coalesce(e.summary ->> 'page', '')), length(${prefix})) = ${prefix}`);
  }
  if (rule.name) where.push(`lower(e.summary ->> 'event') = lower(${params.p(rule.name)})`);
  if (rule.property) where.push(`(e.summary -> 'props' ->> ${params.p(rule.property.key)}) = ${params.p(String(rule.property.value))}`);
  const atLeast = rule.atLeast ?? 1;
  let sql: string;
  if (atLeast === 1 && !rule.amountAtLeast) sql = `EXISTS (SELECT 1 FROM contacts.events e WHERE ${where.join(' AND ')})`;
  else {
    const checks = [`count(*) >= ${params.p(atLeast, '::int')}`];
    if (rule.amountAtLeast) checks.push(`coalesce(sum(e.amount) FILTER (WHERE e.currency = ${currencyParam()}), 0) >= ${params.p(rule.amountAtLeast, '::numeric')}`);
    sql = `(SELECT ${checks.join(' AND ')} FROM contacts.events e WHERE ${where.join(' AND ')})`;
  }
  return rule.did ? sql : `NOT ${sql}`;
}

/** M16-03: survey answers (surveys.responses r) of the contact. */
function surveySql(rule: SurveyCondition, params: Params, tzParam: () => string): string {
  const where = ['r.contact_id = c.id'];
  if (rule.survey) where.push(`r.survey_id = ${params.p(rule.survey.toLowerCase(), '::uuid')}`);
  if (rule.lastDays) where.push(`r.submitted_at >= ${dayStart(`${today(tzParam())} - ${params.p(rule.lastDays, '::int')}`, tzParam())}`);
  let sql: string;
  if (rule.category) {
    sql = `(SELECT r.category FROM surveys.responses r WHERE ${where.join(' AND ')} AND r.category IS NOT NULL ORDER BY r.submitted_at DESC LIMIT 1) = ANY(${params.p(rule.category, '::text[]')})`;
    return rule.did ? `coalesce(${sql}, false)` : `NOT coalesce(${sql}, false)`;
  }
  if (rule.question && rule.answer !== undefined) {
    const key = params.p(rule.question);
    const value = params.p(rule.answer);
    where.push(`(lower(r.answers ->> ${key}) = lower(${value}) OR (jsonb_typeof(r.answers -> ${key}) = 'array' AND r.answers -> ${key} ? ${value}))`);
  }
  sql = `EXISTS (SELECT 1 FROM surveys.responses r WHERE ${where.join(' AND ')})`;
  return rule.did ? sql : `NOT ${sql}`;
}

/** M24-07: exactly the options of its measure, and a range that can match. */
function predictionProblem(rule: PredictionCondition): ConditionProblem | null {
  const keys = Object.keys(rule).filter((key) => key !== 'type' && key !== 'measure').sort().join(',');
  const range = rule.atLeast !== undefined || rule.atMost !== undefined;
  if (rule.atLeast !== undefined && rule.atMost !== undefined && rule.atLeast > rule.atMost) return 'field_invalid';
  switch (rule.measure) {
    case 'clv':
      if (rule.band) return keys === 'band' && rule.band.every((band) => ['top', 'middle', 'low'].includes(band)) ? null : 'field_invalid';
      return range && /^(atLeast|atLeast,atMost|atMost)$/.test(keys) ? null : 'field_invalid';
    case 'p_alive':
      return range && /^(atLeast|atLeast,atMost|atMost)$/.test(keys) && (rule.atLeast ?? 0) <= 100 && (rule.atMost ?? 0) <= 100 ? null : 'field_invalid';
    case 'next_purchase':
      return keys === 'withinDays' || keys === 'overdue' ? null : 'field_invalid';
    case 'discount':
      return keys === 'band' && rule.band!.every((band) => ['high', 'medium', 'low'].includes(band)) ? null : 'field_invalid';
    case 'best_channel':
      return keys === 'channel' ? null : 'field_invalid';
    case 'affinity':
      return keys === 'product' && rule.product!.trim().length > 0 ? null : 'field_invalid';
  }
}

/** M24-07: the person's M24 values (predict.customer_values v), only with profiling consent given. */
function predictionSql(rule: PredictionCondition, params: Params): string {
  const where = ['v.contact_id = c.id'];
  switch (rule.measure) {
    case 'clv':
      if (rule.band) where.push(`v.clv_band = ANY(${params.p(rule.band, '::text[]')})`);
      else where.push('v.spend_12m IS NOT NULL');
      if (rule.atLeast !== undefined) where.push(`v.spend_12m >= ${params.p(rule.atLeast, '::numeric')}`);
      if (rule.atMost !== undefined) where.push(`v.spend_12m <= ${params.p(rule.atMost, '::numeric')}`);
      break;
    case 'p_alive':
      where.push('v.p_alive IS NOT NULL');
      if (rule.atLeast !== undefined) where.push(`v.p_alive * 100 >= ${params.p(rule.atLeast, '::numeric')}`);
      if (rule.atMost !== undefined) where.push(`v.p_alive * 100 <= ${params.p(rule.atMost, '::numeric')}`);
      break;
    case 'next_purchase':
      where.push(
        rule.overdue
          ? `v.next_purchase_status = 'overdue'`
          : `v.next_purchase_status = 'upcoming' AND v.next_purchase_on <= (now() AT TIME ZONE 'UTC')::date + ${params.p(rule.withinDays, '::int')}`,
      );
      break;
    case 'discount':
      where.push(`v.discount_band = ANY(${params.p(rule.band, '::text[]')})`);
      break;
    case 'best_channel':
      where.push(`v.best_channel = ANY(${params.p(rule.channel, '::text[]')})`);
      break;
    case 'affinity':
      where.push(`EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v.affinity, '[]'::jsonb)) s WHERE lower(s ->> 'product') = lower(${params.p(rule.product!.trim())}))`);
      break;
  }
  return `(EXISTS (SELECT 1 FROM predict.customer_values v WHERE ${where.join(' AND ')}) AND coalesce(${latestConsentSql(params.p('profiling'))} = 'given', false))`;
}

/** M17-03: the contact's predicted score (predict.scores p), only with profiling consent given. */
function scoreSql(rule: ScoreCondition, params: Params): string {
  const where = ['p.contact_id = c.id', `p.kind = ${params.p(rule.model)}`];
  if (rule.band) where.push(`p.band = ANY(${params.p(rule.band, '::text[]')})`);
  if (rule.atLeast !== undefined) where.push(`p.score >= ${params.p(rule.atLeast, '::int')}`);
  if (rule.atMost !== undefined) where.push(`p.score <= ${params.p(rule.atMost, '::int')}`);
  return `(EXISTS (SELECT 1 FROM predict.scores p WHERE ${where.join(' AND ')}) AND coalesce(${latestConsentSql(params.p('profiling'))} = 'given', false))`;
}

/** M21-05: the person's account (cdp.account_members / cdp.accounts). */
function accountSql(rule: AccountCondition, params: Params): string {
  const where = ['am.contact_id = c.id', `a.status = 'active'`];
  if (rule.scoreAtLeast !== undefined) where.push(`a.score >= ${params.p(rule.scoreAtLeast, '::int')}`);
  if (rule.scoreAtMost !== undefined) where.push(`a.score <= ${params.p(rule.scoreAtMost, '::int')}`);
  if (rule.industry) where.push(`lower(a.industry) = ANY(${params.p(rule.industry.map((one) => one.toLowerCase()), '::text[]')})`);
  if (rule.size) where.push(`a.size_band = ANY(${params.p(rule.size, '::text[]')})`);
  if (rule.role) where.push(`am.role = ANY(${params.p(rule.role, '::text[]')})`);
  const exists = `EXISTS (SELECT 1 FROM cdp.account_members am JOIN cdp.accounts a ON a.id = am.account_id WHERE ${where.join(' AND ')})`;
  return rule.inAccount === false ? `NOT ${exists}` : exists;
}

/** The latest consent status of one purpose (null: never asked), via the (contact, purpose, time) index. */
export const latestConsentSql = (purposeSql: string) =>
  `(SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = ${purposeSql} ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1)`;

function conditionSql(rule: Condition, context: CompileContext, params: Params, tzParam: () => string, currencyParam: () => string): string {
  switch (rule.type) {
    case 'field': {
      const field = rule.field;
      if ((TEXT_FIELDS as readonly string[]).includes(field)) return textSql(TEXT_COLUMN[field as (typeof TEXT_FIELDS)[number]], rule.operator, rule.value, params);
      if ((DATE_FIELDS as readonly string[]).includes(field)) return timestampSql(`c.${field}`, rule.operator, rule.value, params, tzParam);
      if (field === 'tags') {
        const list = params.p((rule.value as string[]).map((tag) => tag.toLowerCase()), '::text[]');
        return rule.operator === 'has_any' ? `c.tags && ${list}` : rule.operator === 'has_all' ? `c.tags @> ${list}` : `NOT (c.tags && ${list})`;
      }
      if (field === 'brand') {
        const list = params.p(rule.value, '::uuid[]');
        return rule.operator === 'in' ? `c.brand_ids && ${list}` : `NOT (c.brand_ids && ${list})`;
      }
      const column = field === 'country' ? 'c.country' : field === 'language' ? 'c.language' : field === 'owner' ? 'c.owner_id::text' : 'coalesce(c.phone, c.whatsapp)';
      if (rule.operator === 'is_empty') return `${column} IS NULL`;
      if (rule.operator === 'is_not_empty') return `${column} IS NOT NULL`;
      let values = rule.value as string[];
      if (field === 'phone_country') {
        // By calling code: "AE" → numbers starting "+971".
        values = values.map((country) => `+${getCountryCallingCode(country as CountryCode)}%`);
        const list = params.p(values, '::text[]');
        return rule.operator === 'in' ? `${column} LIKE ANY(${list})` : `NOT (coalesce(${column}, '') LIKE ANY(${list}))`;
      }
      if (field === 'owner') values = values.map((item) => item.toLowerCase());
      const list = params.p(values, '::text[]');
      return rule.operator === 'in' ? `${column} = ANY(${list})` : `NOT (coalesce(${column}, '') = ANY(${list}))`;
    }
    case 'custom':
      return customSql(rule, context.customFields.get(rule.key)!, params, tzParam);
    case 'event':
      return eventSql(rule, params, tzParam, currencyParam);
    case 'consent': {
      const latest = latestConsentSql(params.p(rule.purpose));
      return rule.status === 'none' ? `${latest} IS NULL` : `${latest} = ${params.p(rule.status)}`;
    }
    case 'member': {
      const target = context.references.get(rule.of.toLowerCase())!;
      const id = params.p(rule.of.toLowerCase(), '::uuid');
      const exists =
        target.kind === 'list'
          ? `EXISTS (SELECT 1 FROM segments.list_members lm WHERE lm.list_id = ${id} AND lm.contact_id = c.id)`
          : `EXISTS (SELECT 1 FROM segments.memberships sm WHERE sm.segment_id = ${id} AND sm.contact_id = c.id)`;
      return rule.member ? exists : `NOT ${exists}`;
    }
    case 'survey':
      return surveySql(rule, params, tzParam);
    case 'score':
      return scoreSql(rule, params);
    case 'prediction':
      return predictionSql(rule, params);
    case 'account':
      return accountSql(rule, params);
  }
}

/**
 * Compiles a CHECKED document into one SQL condition over `contacts.contacts c`, adding its values
 * to `params`. Call checkRules first: the compiler trusts the document's shape.
 */
export function compileRules(rules: RuleDocument, context: CompileContext, params: Params): string {
  let tz: string | null = null;
  const tzParam = () => (tz ??= params.p(context.timeZone, '::text'));
  let currency: string | null = null;
  const currencyParam = () => (currency ??= params.p(context.currency));
  const group = (node: RuleGroup): string => {
    const parts = node.rules.map((rule) => ('op' in rule ? group(rule) : conditionSql(rule, context, params, tzParam, currencyParam)));
    return `(${parts.join(node.op === 'and' ? ' AND ' : ' OR ')})`;
  };
  return group(rules.root);
}

/** M21-06: a segment is real-time when any condition has a minute window. */
export function isRealtime(rules: RuleDocument | null): boolean {
  const walk = (group: RuleGroup): boolean => group.rules.some((rule) => ('op' in rule ? walk(rule) : rule.type === 'event' && rule.lastMinutes !== undefined));
  return rules ? walk(rules.root) : false;
}

/** M21-06 fix round 1: the longest minute window of a real-time segment (0 when it has none). */
export function realtimeWindowMinutes(rules: RuleDocument | null): number {
  const walk = (group: RuleGroup): number =>
    Math.max(0, ...group.rules.map((rule) => ('op' in rule ? walk(rule) : rule.type === 'event' && rule.lastMinutes !== undefined ? rule.lastMinutes : 0)));
  return rules ? walk(rules.root) : 0;
}

/**
 * M21-06: whether people can JOIN a real-time segment just because time passes ("did not view
 * /pricing in the last 10 minutes"): then the expiry check rebuilds the whole segment, otherwise
 * it re-checks only the members (who leave when their window passes).
 */
export function joinsByTime(rules: RuleDocument | null): boolean {
  const walk = (group: RuleGroup): boolean => group.rules.some((rule) => ('op' in rule ? walk(rule) : rule.type === 'event' && rule.lastMinutes !== undefined && !rule.did));
  return rules ? walk(rules.root) : false;
}

/** Contacts that can ever be in an audience: active, not merged, not erased (tombstoned). */
export const BASE_SQL = `c.status = 'active' AND c.merged_into IS NULL AND c.erased_at IS NULL`;

/** Current consent given for every purpose (the default exclusion). */
export function consentSql(purposes: readonly string[], params: Params): string {
  if (!purposes.length) return 'TRUE';
  return purposes.map((purpose) => `${latestConsentSql(params.p(purpose))} = 'given'`).join(' AND ');
}
