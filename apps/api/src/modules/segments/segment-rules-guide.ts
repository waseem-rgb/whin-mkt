// M01-07: the rule format explained to a model, and precise feedback when a draft is wrong. Both
// are generated from the same constants as the validator (segment-rules.ts), so the description
// can never promise a field or operator the API refuses. The worked examples are checked by tests.
import type { CustomFieldType } from '../contacts/contact-input.js';
import { EVENT_TYPES } from '../contacts/contact-events.service.js';
import {
  checkRules,
  checkValue,
  CODE_FIELDS,
  CONSENT_RULE_STATES,
  CUSTOM_OPERATORS,
  DATE_FIELDS,
  FIELD_OPERATORS,
  FIELDS,
  type FieldName,
  MAX_CONDITIONS,
  MAX_DEPTH,
  type RuleDocument,
  SEGMENT_PURPOSES,
  TEXT_FIELDS,
} from './segment-rules.js';

/** What the person's company offers to draft with (only what this person may see). */
export type DraftContext = {
  customFields: { key: string; label: string; type: CustomFieldType; options: string[] }[];
  /** Active lists and segments this person may use (Agency: their brands only). */
  references: { id: string; kind: 'list' | 'segment'; name: string }[];
};

/** One problem with a draft: where (path), what the format expects there, what was sent, and a hint. */
export type RuleIssue = { path: string; expected: string; received: string; hint?: string };

/** Event types a draft may use: the timeline's marketing events (not internal ones such as "merged"). */
export const DRAFT_EVENTS = EVENT_TYPES.filter((type) => !['merged', 'created', 'consent_changed', 'crm_synced', 'note'].includes(type));
const CHANNELS = ['email', 'whatsapp', 'sms'];
const MARKETING_PURPOSES = SEGMENT_PURPOSES.filter((purpose) => purpose !== 'profiling');

type FieldKind = 'text' | 'code' | 'language' | 'uuid' | 'tags' | 'date';
export function fieldKind(field: FieldName): FieldKind {
  if ((TEXT_FIELDS as readonly string[]).includes(field)) return 'text';
  if ((CODE_FIELDS as readonly string[]).includes(field)) return 'code';
  if (field === 'language') return 'language';
  if (field === 'owner' || field === 'brand') return 'uuid';
  if (field === 'tags') return 'tags';
  return 'date';
}

// ------------------------------------------------------------ worked examples (checked by tests)

export const RULE_EXAMPLES: { says: string; rules: RuleDocument; marketableFor?: string[] }[] = [
  {
    says: 'Dubai customers who bought twice but not in the last 90 days',
    rules: {
      version: 1,
      root: {
        op: 'and',
        rules: [
          { type: 'field', field: 'city', operator: 'equals', value: 'Dubai' },
          { type: 'event', event: 'purchase', did: true, atLeast: 2 },
          { type: 'event', event: 'purchase', did: false, lastDays: 90 },
        ],
      },
    },
  },
  {
    says: 'Hindi speakers who can get WhatsApp messages',
    rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'language', operator: 'in', value: ['hi'] }, { type: 'consent', purpose: 'whatsapp', status: 'given' }] } },
    marketableFor: ['whatsapp'],
  },
  {
    says: 'Everyone with email consent',
    rules: { version: 1, root: { op: 'and', rules: [{ type: 'consent', purpose: 'email', status: 'given' }] } },
    marketableFor: ['email'],
  },
  {
    says: 'People in the UAE or India who signed up in the last 30 days',
    rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['AE', 'IN'] }, { type: 'field', field: 'created_at', operator: 'within_last_days', value: 30 }] } },
  },
  {
    says: 'VIPs in Mumbai or Pune who spent at least 10,000 in the last year',
    rules: {
      version: 1,
      root: {
        op: 'and',
        rules: [
          { type: 'field', field: 'tags', operator: 'has_any', value: ['vip'] },
          { op: 'or', rules: [{ type: 'field', field: 'city', operator: 'equals', value: 'Mumbai' }, { type: 'field', field: 'city', operator: 'equals', value: 'Pune' }] },
          { type: 'event', event: 'purchase', did: true, lastDays: 365, amountAtLeast: '10000.00' },
        ],
      },
    },
  },
  {
    says: 'Opened an email in the last 60 days but never clicked',
    rules: { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'message_opened', channel: 'email', did: true, lastDays: 60 }, { type: 'event', event: 'message_clicked', did: false }] } },
  },
];

// ------------------------------------------------------------ the description for the model

const fieldLine = (fields: readonly FieldName[], note: string) => `${fields.join(', ')} ${note}: ${[...new Set(fields.flatMap((field) => FIELD_OPERATORS[field]))].join(' | ')}`;

/** The rule format, complete and compact, with this company's custom fields, lists and segments. */
export function rulesGuide(context: DraftContext): string {
  const custom = context.customFields.length
    ? context.customFields.map((field) => `${field.key} (${field.type}${field.type === 'select' && field.options.length ? `: ${field.options.slice(0, 20).join(' | ')}` : ''}; "${field.label}")`).join(', ')
    : 'none';
  const references = context.references.length ? context.references.slice(0, 40).map((item) => `${item.id} = ${item.kind} "${item.name}"`).join('; ') : 'none';
  return [
    'Input: ONE segment rule document, exactly {"version":1,"root":{"op":"and"|"or","rules":[...]}}, plus optional "marketableFor": the consent purposes every member must have given' +
      ` (${MARKETING_PURPOSES.join(' | ')}; default ["email"]; use ["whatsapp"] for WhatsApp audiences, ["sms"] for SMS).`,
    `Each item of "rules" is a condition or a nested group {"op","rules"} (at most ${MAX_DEPTH} levels, ${MAX_CONDITIONS} conditions). Every condition has a "type":`,
    `1. {"type":"field","field":F,"operator":O,"value":V}. Fields and their operators:`,
    `   ${fieldLine(TEXT_FIELDS, '(text; value a string, "in"/"not_in" an array of strings; case-insensitive)')}`,
    `   ${fieldLine(CODE_FIELDS, '(value ISO country codes such as ["AE","IN"]; phone_country is by calling code)')}`,
    `   ${fieldLine(['language'], '(value ["en"|"ar"|"hi"])')}`,
    `   ${fieldLine(['owner', 'brand'], '(value an array of ids)')}`,
    `   ${fieldLine(['tags'], '(value an array of tags such as ["vip"])')}`,
    `   ${fieldLine(DATE_FIELDS, '(created_at = when the contact was added; before/after "YYYY-MM-DD", between {"from","to"}, within_last_days/more_than_days_ago a whole number of days)')}`,
    '   is_empty and is_not_empty take no value.',
    `2. {"type":"custom","key":K,"operator":O,"value":V}. This company's custom fields: ${custom}. Operators by type: ${Object.entries(CUSTOM_OPERATORS)
      .map(([type, operators]) => `${type}: ${operators.join(' | ')}`)
      .join('; ')}.`,
    `3. {"type":"event","event":E,"did":true|false,"atLeast"?:n,"lastDays"?:n,"from"?:"YYYY-MM-DD","to"?:"YYYY-MM-DD","channel"?:${CHANNELS.join('|')},"amountAtLeast"?:"10000.00"}. Events: ${DRAFT_EVENTS.join(', ')}. ` +
      'did:true = at least atLeast (default 1) such events in the window; did:false = none in the window (no window: ever). Use lastDays OR from/to, not both. amountAtLeast is a decimal string (sum in the company currency).',
    `4. {"type":"consent","purpose":${SEGMENT_PURPOSES.join('|')},"status":${CONSENT_RULE_STATES.join('|')}} (the latest consent status; "none" = never asked).`,
    `5. {"type":"member","of":"<id>","member":true|false}. Lists and segments: ${references}.`,
    'Nothing else exists: no "consent.email" field, no "purchases" or "orders" field (use events), no cities list (any city text works).',
    'Examples:',
    ...RULE_EXAMPLES.map((example) => `- "${example.says}" → ${JSON.stringify({ ...example.rules, ...(example.marketableFor ? { marketableFor: example.marketableFor } : {}) })}`),
    'Result: the audience count, how many are left out for missing consent, and the rules in plain words. When something is wrong you get problems with path, expected, received and a hint: fix exactly those and call again.',
  ].join('\n');
}

// ------------------------------------------------------------ precise feedback

const shown = (value: unknown) => {
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length]!;
}

/** The closest names (at most 3) to what was sent. */
export function nearest(sent: string, names: readonly string[]): string[] {
  const lower = sent.toLowerCase();
  return names
    .map((name) => ({ name, score: name.includes(lower) || lower.includes(name) ? 0 : distance(lower, name) }))
    .filter((item) => item.score <= Math.max(2, Math.floor(item.name.length / 3)))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map((item) => item.name);
}

const CONSENT_HINT = (purpose = 'email') => `for consent use {"type":"consent","purpose":"${(SEGMENT_PURPOSES as readonly string[]).includes(purpose) ? purpose : 'email'}","status":"given"}`;
const EVENT_HINT = 'for purchases or other activity use {"type":"event","event":"purchase","did":true,"atLeast":2,"lastDays":90}';
const WRAP_HINT = 'send the whole document: {"version":1,"root":{"op":"and","rules":[ ...conditions... ]}}';

/** Why a "field" name is wrong, and what to use instead. */
function fieldHint(field: string, context: DraftContext): string {
  const lower = field.toLowerCase();
  if (lower.includes('consent') || (SEGMENT_PURPOSES as readonly string[]).includes(lower)) return CONSENT_HINT(/(email|whatsapp|sms|calls|profiling)/.exec(lower)?.[1]);
  const key = lower.replace(/^custom[._]/, '');
  if (context.customFields.some((item) => item.key === key)) return `"${key}" is a custom field: use {"type":"custom","key":"${key}","operator":...}`;
  if (/purchas|order|bought|spend|spent|buy|event|visit|open|click/.test(lower)) return EVENT_HINT;
  const close = nearest(lower, [...FIELDS, ...context.customFields.map((item) => item.key)]);
  return close.length ? `nearest fields: ${close.join(', ')}` : `fields are ${FIELDS.join(', ')} (custom fields use "type":"custom")`;
}

/** What a value must look like for this field kind and operator. */
function expectedValue(kind: FieldKind | 'number' | 'select', operator: string, options: string[] = []): string {
  if (operator === 'is_empty' || operator === 'is_not_empty') return 'no "value"';
  if (kind === 'date' || ['before', 'after', 'between', 'within_last_days', 'more_than_days_ago'].includes(operator)) {
    if (operator === 'between') return '{"from":"YYYY-MM-DD","to":"YYYY-MM-DD"} (from ≤ to)';
    if (operator === 'within_last_days' || operator === 'more_than_days_ago') return 'a whole number of days from 1 to 3650';
    return 'a day "YYYY-MM-DD"';
  }
  if (kind === 'number') return 'a number (or a decimal string)';
  if (kind === 'tags') return 'an array of tags, e.g. ["vip"]';
  if (kind === 'code') return 'an array of ISO country codes, e.g. ["AE","IN"]';
  if (kind === 'language') return 'an array of "en", "ar", "hi"';
  if (kind === 'uuid') return 'an array of ids';
  if (kind === 'select') return `an array of these options: ${options.join(', ') || '(none defined)'}`;
  if (operator === 'in' || operator === 'not_in') return 'a non-empty array of strings';
  return 'a non-empty string (at most 200 characters)';
}

function operatorHint(operator: unknown, allowed: readonly string[]): string | undefined {
  const map: Record<string, string> = { '=': 'equals', '==': 'equals', eq: 'equals', is: 'equals', '!=': 'not_equals', neq: 'not_equals', includes: 'contains', like: 'contains', any: 'has_any', has: 'has_any', in_last_days: 'within_last_days', last_days: 'within_last_days' };
  const guess = typeof operator === 'string' ? (map[operator.toLowerCase()] ?? nearest(operator, allowed)[0]) : undefined;
  return guess && allowed.includes(guess) ? `use "${guess}"` : undefined;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isInt = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * Every problem with a draft (the tool input: a rule document plus optional marketableFor), each
 * with its path (as root.rules[0].field), what is expected, what was received and a hint. Empty
 * when the draft is valid. The validator (checkRules) stays the authority: anything it still finds
 * is reported too.
 */
export function explainDraft(input: unknown, context: DraftContext): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const add = (path: string, expected: string, received: unknown, hint?: string) => issues.push({ path, expected, received: shown(received), ...(hint ? { hint } : {}) });
  if (!isRecord(input)) {
    add('(document)', 'an object {"version":1,"root":{"op":"and","rules":[...]}}', input, WRAP_HINT);
    return issues;
  }
  for (const key of Object.keys(input)) {
    if (!['version', 'root', 'marketableFor'].includes(key)) add(key, 'only "version", "root" and "marketableFor" at the top', input[key], key === 'rules' ? WRAP_HINT : undefined);
  }
  if (input.version !== 1) add('version', '1', input.version);
  if (input.marketableFor !== undefined) {
    const value = input.marketableFor;
    if (!Array.isArray(value) || !value.length || value.some((item) => !(SEGMENT_PURPOSES as readonly unknown[]).includes(item))) {
      add('marketableFor', `a non-empty array of ${MARKETING_PURPOSES.map((purpose) => `"${purpose}"`).join(', ')}`, value);
    }
  }
  let conditions = 0;
  const allowedCustom = new Map(context.customFields.map((field) => [field.key, field]));

  const group = (value: unknown, path: string, depth: number) => {
    if (!isRecord(value)) return add(path, 'a group {"op":"and"|"or","rules":[...]}', value);
    if (depth > MAX_DEPTH) return add(path, `groups nested at most ${MAX_DEPTH} levels deep`, '(deeper)');
    for (const key of Object.keys(value)) if (key !== 'op' && key !== 'rules') add(`${path}.${key}`, 'a group has only "op" and "rules"', value[key]);
    if (value.op !== 'and' && value.op !== 'or') add(`${path}.op`, '"and" or "or"', value.op);
    if (!Array.isArray(value.rules) || value.rules.length === 0) {
      return add(`${path}.rules`, 'a non-empty array of conditions or groups', value.rules, isRecord(value.rules) ? 'rules must be an array: "rules":[{...}]' : undefined);
    }
    value.rules.forEach((rule, index) => {
      const at = `${path}.rules[${index}]`;
      if (isRecord(rule) && rule.type === undefined && ('op' in rule || 'rules' in rule)) group(rule, at, depth + 1);
      else condition(rule, at);
    });
  };

  const condition = (rule: unknown, path: string) => {
    conditions += 1;
    if (!isRecord(rule)) return add(path, 'a condition object with a "type"', rule);
    const only = (keys: string[]) => {
      for (const key of Object.keys(rule)) if (!keys.includes(key)) add(`${path}.${key}`, `a ${String(rule.type)} condition has only ${keys.map((item) => `"${item}"`).join(', ')}`, rule[key]);
    };
    switch (rule.type) {
      case 'field': {
        only(['type', 'field', 'operator', 'value']);
        const field = rule.field;
        if (typeof field !== 'string' || !(FIELDS as readonly string[]).includes(field)) {
          return add(`${path}.field`, `one of ${FIELDS.join(', ')}`, field, typeof field === 'string' ? `'${field}' is not a field; ${fieldHint(field, context)}` : undefined);
        }
        const allowed = FIELD_OPERATORS[field as FieldName];
        if (typeof rule.operator !== 'string' || !allowed.includes(rule.operator)) return add(`${path}.operator`, `for ${field}: ${allowed.join(', ')}`, rule.operator, operatorHint(rule.operator, allowed));
        const kind = fieldKind(field as FieldName);
        if (!checkValue(rule.operator, rule.value, kind)) {
          const hint =
            kind === 'text' && Array.isArray(rule.value) && rule.operator === 'equals'
              ? 'for several values use "operator":"in"'
              : kind === 'code' && typeof rule.value === 'string'
                ? `use an array of codes, e.g. ["${rule.value.slice(0, 2).toUpperCase()}"]`
                : kind === 'language' && typeof rule.value === 'string'
                  ? `use an array, e.g. ["${rule.value.slice(0, 2).toLowerCase()}"]`
                  : undefined;
          add(`${path}.value`, expectedValue(kind, rule.operator), rule.value, hint);
        }
        return;
      }
      case 'custom': {
        only(['type', 'key', 'operator', 'value']);
        const field = typeof rule.key === 'string' ? allowedCustom.get(rule.key) : undefined;
        if (!field) {
          const keys = [...allowedCustom.keys()];
          const close = typeof rule.key === 'string' ? nearest(rule.key, keys) : [];
          return add(`${path}.key`, keys.length ? `one of this company's custom fields: ${keys.join(', ')}` : 'a custom field key (this company has none)', rule.key, close.length ? `nearest: ${close.join(', ')}` : undefined);
        }
        const allowed = CUSTOM_OPERATORS[field.type];
        if (typeof rule.operator !== 'string' || !allowed.includes(rule.operator)) return add(`${path}.operator`, `for ${field.key} (${field.type}): ${allowed.join(', ')}`, rule.operator, operatorHint(rule.operator, allowed));
        if (!checkValue(rule.operator, rule.value, field.type === 'text' ? 'text' : field.type, field.options)) add(`${path}.value`, expectedValue(field.type === 'text' ? 'text' : field.type, rule.operator, field.options), rule.value);
        return;
      }
      case 'event': {
        only(['type', 'event', 'did', 'atLeast', 'lastDays', 'from', 'to', 'channel', 'amountAtLeast']);
        if (typeof rule.event !== 'string' || !(DRAFT_EVENTS as readonly string[]).includes(rule.event)) {
          const close = typeof rule.event === 'string' ? nearest(rule.event, DRAFT_EVENTS) : [];
          add(`${path}.event`, `one of ${DRAFT_EVENTS.join(', ')}`, rule.event, close.length ? `nearest: ${close.join(', ')}` : undefined);
        }
        if (typeof rule.did !== 'boolean') add(`${path}.did`, 'true (did it) or false (did not)', rule.did);
        if (rule.atLeast !== undefined && !isInt(rule.atLeast, 1, 10000)) add(`${path}.atLeast`, 'a whole number from 1 to 10000', rule.atLeast);
        if (rule.lastDays !== undefined && !isInt(rule.lastDays, 1, 3650)) add(`${path}.lastDays`, 'a whole number of days from 1 to 3650', rule.lastDays);
        for (const key of ['from', 'to'] as const) if (rule[key] !== undefined && (typeof rule[key] !== 'string' || !DATE.test(rule[key] as string))) add(`${path}.${key}`, 'a day "YYYY-MM-DD"', rule[key]);
        if (rule.lastDays !== undefined && (rule.from !== undefined || rule.to !== undefined)) add(`${path}.lastDays`, 'either lastDays or from/to, not both', rule.lastDays);
        if (rule.channel !== undefined && !CHANNELS.includes(rule.channel as string)) add(`${path}.channel`, `one of ${CHANNELS.join(', ')}`, rule.channel);
        if (rule.amountAtLeast !== undefined && (typeof rule.amountAtLeast !== 'string' || !/^\d{1,14}(\.\d{1,4})?$/.test(rule.amountAtLeast))) {
          add(`${path}.amountAtLeast`, 'a decimal string such as "10000.00"', rule.amountAtLeast, typeof rule.amountAtLeast === 'number' ? `send "${rule.amountAtLeast}" as a string` : undefined);
        }
        return;
      }
      case 'consent': {
        only(['type', 'purpose', 'status']);
        if (!(SEGMENT_PURPOSES as readonly unknown[]).includes(rule.purpose)) add(`${path}.purpose`, `one of ${SEGMENT_PURPOSES.join(', ')}`, rule.purpose);
        if (!(CONSENT_RULE_STATES as readonly unknown[]).includes(rule.status)) {
          add(`${path}.status`, `one of ${CONSENT_RULE_STATES.join(', ')}`, rule.status, rule.status === true || rule.value === true ? 'consent given is "status":"given"' : undefined);
        }
        return;
      }
      case 'member': {
        only(['type', 'of', 'member']);
        const known = typeof rule.of === 'string' && UUID.test(rule.of) && context.references.some((item) => item.id === (rule.of as string).toLowerCase());
        if (!known) add(`${path}.of`, context.references.length ? `the id of one of: ${context.references.slice(0, 10).map((item) => `${item.id} ("${item.name}")`).join(', ')}` : 'a list or segment id (there are none you can use)', rule.of);
        if (typeof rule.member !== 'boolean') add(`${path}.member`, 'true or false', rule.member);
        return;
      }
      default: {
        // No (or a wrong) type: say which condition the keys look like.
        const hint =
          typeof rule.field === 'string'
            ? (FIELDS as readonly string[]).includes(rule.field)
              ? `add "type":"field"`
              : `'${rule.field}' is not a field; ${fieldHint(rule.field, context)}`
            : 'purpose' in rule
              ? 'add "type":"consent"'
              : 'event' in rule
                ? 'add "type":"event"'
                : undefined;
        add(`${path}.type`, 'one of field, custom, event, consent, member', rule.type, hint);
      }
    }
  };

  if (input.root === undefined) {
    add('root', '{"op":"and","rules":[...]}', undefined, WRAP_HINT);
    // The live check's mistake: conditions sent as "rules" at the top. Explain them too, so the
    // model learns the condition shape (e.g. consent) in the same answer.
    const sent = input.rules;
    if (isRecord(sent) && sent.type === undefined && ('op' in sent || 'rules' in sent)) group(sent, 'rules', 1);
    else if (isRecord(sent)) condition(sent, 'rules');
    else if (Array.isArray(sent)) sent.slice(0, 10).forEach((rule, index) => condition(rule, `rules[${index}]`));
    return issues.slice(0, 10);
  }
  group(input.root, 'root', 1);
  if (conditions > MAX_CONDITIONS) add('root', `at most ${MAX_CONDITIONS} conditions`, `${conditions} conditions`);
  if (issues.length) return issues.slice(0, 10);
  // The validator is the authority: report anything else it finds (e.g. a date that does not exist).
  const references = new Map(context.references.map((item) => [item.id, { kind: item.kind, active: true }]));
  const customFields = new Map(context.customFields.map((field) => [field.key, field.type]));
  return checkRules({ version: input.version, root: input.root }, { customFields, references }).map((problem) => ({
    path: problem.field.replace(/^rules\./, '').replace(/\.rules\.(\d+)/g, '.rules[$1]'),
    expected: 'a valid value (see the format)',
    received: problem.code,
  }));
}
