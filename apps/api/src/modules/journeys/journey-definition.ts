// M09-02, M09-03, M09-04: what a journey version is made of, and the checks on its shape. A
// definition is canvas-ready (M09-01 draws it later): nodes with positions and edges between them;
// a branch has a "yes" and a "no" edge. Pure functions: no database (the service checks that the
// templates, lists, people and forms it names exist and may be used).
import type { FieldProblem } from '../../errors/api-error.js';

export const TRIGGER_KINDS = [
  'form_submitted',
  'page_visit',
  'segment_joined',
  'lead_stage_changed',
  'score_changed',
  'email_opened',
  'email_clicked',
  'whatsapp_read',
  'whatsapp_clicked',
  'whatsapp_replied',
  'sms_replied',
  'purchase',
  'crm_stage_changed',
  // M14-04: an event's registrations (a place, the waitlist, cancelled) and, after it ended, who came and who did not.
  'event_registered',
  'event_waitlisted',
  'event_cancelled',
  'event_attended',
  'event_no_show',
  'date',
  'manual',
] as const;
/** M14-04: the event triggers (each may name one event; else any event of the journey's brand). */
export const EVENT_TRIGGER_KINDS = ['event_registered', 'event_waitlisted', 'event_cancelled', 'event_attended', 'event_no_show'] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export const SEND_TYPES = ['send_email', 'send_whatsapp', 'send_sms', 'send_push'] as const;
export const NODE_TYPES = [
  ...SEND_TYPES,
  'wait',
  'branch',
  'update_field',
  'tag',
  'list',
  'lead_stage',
  'assign_owner',
  'create_task',
  'notify',
  'crm',
  'ad_audience',
  'webhook',
  'exit',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export type SendType = (typeof SEND_TYPES)[number];

/** Events a branch or goal may look for (since the contact entered the journey). */
export const EVENT_KINDS = ['email_opened', 'email_clicked', 'whatsapp_read', 'whatsapp_clicked', 'whatsapp_replied', 'sms_replied', 'form_submitted', 'page_visit', 'purchase'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const LEAD_STAGES = ['mql', 'sql', 'working', 'qualified', 'won', 'lost'] as const;
/** What "Change lead stage" may set (won needs an amount and SQL a hand-off: people do those). */
export const SETTABLE_LEAD_STATUSES = ['working', 'qualified', 'lost'] as const;
export const CONSENT_PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
/** Contact fields a branch may test and "Update a field" may set (plus the company's own fields as custom.<key>). */
export const CONTACT_FIELDS = ['city', 'country', 'language', 'company_name', 'source'] as const;
export const SETTABLE_FIELDS = ['city', 'company_name', 'language'] as const;
export const AD_PLATFORMS = ['meta', 'google', 'linkedin'] as const;
export const PUSH_CATEGORIES = ['promotional', 'transactional', 'service'] as const;

/** The condition shapes in words, for the Journey agent's tool description (M09-05). */
export const CONDITION_HELP =
  '{"kind":"event","event":"<event>","happened":true} (since the contact entered), {"kind":"score","op":"gte"|"lt","value":0-1000}, ' +
  '{"kind":"consent","purpose":"email"|"whatsapp"|"sms"|"calls"|"profiling","given":true}, {"kind":"tag","tag":"<tag>","has":true}, ' +
  '{"kind":"field","field":"city"|"country"|"language"|"company_name"|"source","op":"equals"|"not_equals"|"contains"|"is_set"|"is_not_set","value":"<text>"}, ' +
  '{"kind":"prediction","measure":"clv_band"|"discount_band"|"best_channel"|"next_purchase","value":"top|middle|low"|"high|medium|low"|"email|whatsapp|sms|push"|"due_7|due_30|overdue"}.';

/** M24-07: what a prediction condition may test, and the values of each (WD-279). */
export const PREDICTION_VALUES = {
  clv_band: ['top', 'middle', 'low'],
  discount_band: ['high', 'medium', 'low'],
  best_channel: ['email', 'whatsapp', 'sms', 'push'],
  next_purchase: ['due_7', 'due_30', 'overdue'],
} as const;
export type PredictionMeasure = keyof typeof PREDICTION_VALUES;

export type Condition =
  | { kind: 'field'; field: string; op: 'equals' | 'not_equals' | 'contains' | 'is_set' | 'is_not_set'; value?: string }
  | { kind: 'consent'; purpose: (typeof CONSENT_PURPOSES)[number]; given: boolean }
  | { kind: 'score'; op: 'gte' | 'lt'; value: number }
  | { kind: 'event'; event: EventKind; happened: boolean }
  | { kind: 'tag'; tag: string; has: boolean }
  | { kind: 'prediction'; measure: PredictionMeasure; value: string };

export type Trigger = {
  kind: TriggerKind;
  formId?: string | null;
  pageId?: string | null;
  segmentId?: string | null;
  /** M14-04: the event an event trigger listens to (null: any event of the brand). */
  eventId?: string | null;
  stage?: string | null;
  atLeast?: number | null;
  source?: 'any' | 'finance' | 'manual';
  minAmount?: string | null;
  field?: string | null;
  offsetDays?: number;
  time?: string;
};

export type Entry = { reEntry: 'never' | 'after_exit' | 'after_days'; days?: number };
export type Goal = { condition: Condition } | null;

export type JourneyNode = { id: string; type: NodeType; position: { x: number; y: number }; config: Record<string, unknown> };
export type JourneyEdge = { from: string; to: string; branch?: 'yes' | 'no' };
export type Definition = { trigger: Trigger; entry: Entry; goal: Goal; start: string | null; nodes: JourneyNode[]; edges: JourneyEdge[] };

export const MAX_NODES = 60;
const NODE_ID = /^[a-z0-9_-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONEY = /^\d{1,12}(\.\d{1,4})?$/;
const CUSTOM = /^custom\.[a-z][a-z0-9_]{0,39}$/;
const TAG = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : null);
const int = (value: unknown, min: number, max: number): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null);

export function emptyDefinition(): Definition {
  return { trigger: { kind: 'manual' }, entry: { reEntry: 'never' }, goal: null, start: null, nodes: [], edges: [] };
}

/**
 * Reads a definition from a request body (or the database). Unknown keys are dropped; each problem
 * is named by its path (definition.nodes.2.config.templateId). With `strict` the journey must be
 * complete enough to go live (a start step, every send has its template…).
 */
export function parseDefinition(raw: unknown, strict: boolean): { definition: Definition; problems: FieldProblem[] } {
  const problems: FieldProblem[] = [];
  const bad = (field: string, code: FieldProblem['code'] = 'field_invalid') => problems.push({ field: `definition.${field}`, code });
  const input = isObject(raw) ? raw : {};
  if (!isObject(raw)) bad('', 'field_required');

  const trigger = parseTrigger(input.trigger, bad, strict);
  const entryRaw = isObject(input.entry) ? input.entry : {};
  const reEntry = (['never', 'after_exit', 'after_days'] as const).find((value) => value === entryRaw.reEntry) ?? 'never';
  const entry: Entry = { reEntry };
  if (reEntry === 'after_days') {
    const days = int(entryRaw.days, 1, 365);
    if (days === null) bad('entry.days');
    else entry.days = days;
  }
  let goal: Goal = null;
  if (input.goal !== undefined && input.goal !== null) {
    const condition = parseCondition(isObject(input.goal) ? input.goal.condition : undefined, (path) => bad(`goal.condition${path}`));
    if (condition) goal = { condition };
  }

  const nodes: JourneyNode[] = [];
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  if (input.nodes !== undefined && !Array.isArray(input.nodes)) bad('nodes');
  if (rawNodes.length > MAX_NODES) bad('nodes', 'journey_too_many_steps');
  const ids = new Set<string>();
  for (const [index, item] of rawNodes.slice(0, MAX_NODES).entries()) {
    const at = `nodes.${index}`;
    if (!isObject(item)) {
      bad(at);
      continue;
    }
    const id = typeof item.id === 'string' && NODE_ID.test(item.id) ? item.id : null;
    if (!id || ids.has(id)) {
      bad(`${at}.id`);
      continue;
    }
    ids.add(id);
    const type = (NODE_TYPES as readonly unknown[]).includes(item.type) ? (item.type as NodeType) : null;
    if (!type) {
      bad(`${at}.type`, 'invalid_choice');
      continue;
    }
    const position = isObject(item.position) && Number.isFinite(item.position.x) && Number.isFinite(item.position.y) ? { x: Math.round(item.position.x as number), y: Math.round(item.position.y as number) } : { x: 0, y: index * 120 };
    const config = parseConfig(type, isObject(item.config) ? item.config : {}, (path, code) => bad(`${at}.config${path}`, code), strict);
    nodes.push({ id, type, position, config });
  }

  const edges: JourneyEdge[] = [];
  const rawEdges = Array.isArray(input.edges) ? input.edges : [];
  for (const [index, item] of rawEdges.slice(0, MAX_NODES * 2).entries()) {
    if (!isObject(item) || typeof item.from !== 'string' || typeof item.to !== 'string' || !ids.has(item.from) || !ids.has(item.to) || item.from === item.to) {
      bad(`edges.${index}`);
      continue;
    }
    const from = nodes.find((node) => node.id === item.from)!;
    const branch = item.branch === 'yes' || item.branch === 'no' ? item.branch : undefined;
    if ((from.type === 'branch') !== Boolean(branch)) {
      bad(`edges.${index}.branch`);
      continue;
    }
    if (from.type === 'exit') {
      bad(`edges.${index}`);
      continue;
    }
    if (edges.some((edge) => edge.from === item.from && edge.branch === branch)) {
      bad(`edges.${index}`, 'journey_edge_duplicate');
      continue;
    }
    edges.push({ from: item.from, to: item.to, ...(branch ? { branch } : {}) });
  }

  const start = typeof input.start === 'string' && ids.has(input.start) ? input.start : null;
  if (input.start !== undefined && input.start !== null && !start) bad('start');
  const definition: Definition = { trigger, entry, goal, start, nodes, edges };

  // CW-6 (WD-106): no loop anywhere, even among steps the start does not reach. Each step has at
  // most one way in, so following the ways in backwards from any step must end.
  const into = new Map<string, string[]>();
  for (const edge of edges) into.set(edge.to, [...(into.get(edge.to) ?? []), edge.from]);
  const looped = nodes.some((node) => {
    const visited = new Set<string>([node.id]);
    let at = node.id;
    for (;;) {
      const from = into.get(at);
      if (!from || from.length !== 1) return false;
      at = from[0]!;
      if (visited.has(at)) return true;
      visited.add(at);
    }
  });
  let loopFound = false;
  const loop = (field: string) => {
    if (!loopFound) bad(field, 'journey_has_loop');
    loopFound = true;
  };

  // The shape: from the start step, every step is reached once (no loops, nothing left over).
  if (nodes.length) {
    if (!start) bad('start', strict ? 'journey_no_start' : 'field_invalid');
    else {
      if (edges.some((edge) => edge.to === start)) loop('start');
      const incoming = new Map<string, number>();
      for (const edge of edges) incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
      if ([...incoming.values()].some((count) => count > 1)) loop('edges');
      const seen = new Set<string>();
      const stack = [start];
      while (stack.length) {
        const id = stack.pop()!;
        if (seen.has(id)) {
          loop('edges');
          break;
        }
        seen.add(id);
        for (const edge of edges) if (edge.from === id) stack.push(edge.to);
      }
      if (strict && seen.size !== nodes.length) bad('nodes', 'journey_unreachable_step');
    }
  } else if (strict) bad('nodes', 'journey_no_steps');
  if (looped) loop('edges');
  if (strict && trigger.kind !== 'manual' && trigger.kind !== 'date' && !(TRIGGER_KINDS as readonly string[]).includes(trigger.kind)) bad('trigger.kind', 'invalid_choice');
  return { definition, problems };
}

/** A draft may leave a trigger's choice empty ("to fill", M09-05 / M09-06); going live needs it. */
function parseTrigger(raw: unknown, bad: (field: string, code?: FieldProblem['code']) => void, strict: boolean): Trigger {
  if (!isObject(raw)) return { kind: 'manual' };
  const kind = (TRIGGER_KINDS as readonly unknown[]).includes(raw.kind) ? (raw.kind as TriggerKind) : null;
  if (!kind) {
    bad('trigger.kind', 'invalid_choice');
    return { kind: 'manual' };
  }
  const trigger: Trigger = { kind };
  const optionalId = (key: 'formId' | 'pageId' | 'segmentId' | 'eventId') => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') trigger[key] = null;
    else if (isUuid(raw[key])) trigger[key] = raw[key] as string;
    else bad(`trigger.${key}`);
  };
  switch (kind) {
    case 'form_submitted':
      optionalId('formId');
      break;
    case 'page_visit':
      optionalId('pageId');
      break;
    case 'event_registered':
    case 'event_waitlisted':
    case 'event_cancelled':
    case 'event_attended':
    case 'event_no_show':
      optionalId('eventId');
      break;
    case 'segment_joined':
      optionalId('segmentId');
      if (!trigger.segmentId && strict) bad('trigger.segmentId', 'field_required');
      break;
    case 'lead_stage_changed':
      if (raw.stage === undefined || raw.stage === null || raw.stage === '') trigger.stage = null;
      else if ((LEAD_STAGES as readonly unknown[]).includes(raw.stage)) trigger.stage = raw.stage as string;
      else bad('trigger.stage', 'invalid_choice');
      break;
    case 'crm_stage_changed':
      trigger.stage = raw.stage === undefined || raw.stage === null || raw.stage === '' ? null : text(raw.stage, 60);
      if (raw.stage && !trigger.stage) bad('trigger.stage');
      break;
    case 'score_changed': {
      const value = int(raw.atLeast, 1, 1000);
      if (value === null && (strict || (raw.atLeast !== undefined && raw.atLeast !== null))) bad('trigger.atLeast', raw.atLeast === undefined || raw.atLeast === null ? 'field_required' : 'field_invalid');
      trigger.atLeast = value;
      break;
    }
    case 'purchase':
      trigger.source = raw.source === 'finance' || raw.source === 'manual' ? raw.source : 'any';
      if (raw.minAmount === undefined || raw.minAmount === null || raw.minAmount === '') trigger.minAmount = null;
      else if (typeof raw.minAmount === 'string' && MONEY.test(raw.minAmount)) trigger.minAmount = raw.minAmount;
      else bad('trigger.minAmount');
      break;
    case 'date': {
      trigger.field = typeof raw.field === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(raw.field) ? raw.field : null;
      if (!trigger.field && (strict || (raw.field !== undefined && raw.field !== null && raw.field !== ''))) bad('trigger.field', raw.field ? 'field_invalid' : 'field_required');
      const offset = raw.offsetDays === undefined ? 0 : int(raw.offsetDays, -30, 30);
      if (offset === null) bad('trigger.offsetDays');
      trigger.offsetDays = offset ?? 0;
      trigger.time = typeof raw.time === 'string' && TIME.test(raw.time) ? raw.time : '10:00';
      if (raw.time !== undefined && trigger.time !== raw.time) bad('trigger.time');
      break;
    }
    default:
      break;
  }
  return trigger;
}

/**
 * M24-07 fix round 1: where a definition uses a prediction condition (a branch or the goal). A
 * prediction shows who is likely to buy or spend, so as for segments (WD-222) only people with
 * scores:view may save one.
 */
export function predictionFields(definition: Definition): string[] {
  const fields: string[] = [];
  if (definition.goal?.condition.kind === 'prediction') fields.push('definition.goal.condition');
  definition.nodes.forEach((node, index) => {
    const condition = node.config.condition as Condition | null | undefined;
    if (node.type === 'branch' && condition?.kind === 'prediction') fields.push(`definition.nodes.${index}.config.condition`);
  });
  return fields;
}

export function parseCondition(raw: unknown, bad: (path: string) => void): Condition | null {
  if (!isObject(raw)) {
    bad('');
    return null;
  }
  switch (raw.kind) {
    case 'field': {
      const field = typeof raw.field === 'string' && ((CONTACT_FIELDS as readonly string[]).includes(raw.field) || CUSTOM.test(raw.field)) ? raw.field : null;
      const op = (['equals', 'not_equals', 'contains', 'is_set', 'is_not_set'] as const).find((value) => value === raw.op) ?? null;
      if (!field) bad('.field');
      if (!op) bad('.op');
      const needsValue = op !== 'is_set' && op !== 'is_not_set';
      const value = needsValue ? text(raw.value, 200) : undefined;
      if (needsValue && !value) bad('.value');
      if (!field || !op || (needsValue && !value)) return null;
      return { kind: 'field', field, op, ...(value ? { value } : {}) };
    }
    case 'consent': {
      const purpose = (CONSENT_PURPOSES as readonly unknown[]).includes(raw.purpose) ? (raw.purpose as (Condition & { kind: 'consent' })['purpose']) : null;
      if (!purpose) {
        bad('.purpose');
        return null;
      }
      return { kind: 'consent', purpose, given: raw.given !== false };
    }
    case 'score': {
      const op = raw.op === 'lt' ? 'lt' : raw.op === 'gte' ? 'gte' : null;
      const value = int(raw.value, 0, 1000);
      if (!op) bad('.op');
      if (value === null) bad('.value');
      return op && value !== null ? { kind: 'score', op, value } : null;
    }
    case 'prediction': {
      const measure = Object.keys(PREDICTION_VALUES).includes(raw.measure as string) ? (raw.measure as PredictionMeasure) : null;
      if (!measure) {
        bad('.measure');
        return null;
      }
      const value = (PREDICTION_VALUES[measure] as readonly unknown[]).includes(raw.value) ? (raw.value as string) : null;
      if (!value) {
        bad('.value');
        return null;
      }
      return { kind: 'prediction', measure, value };
    }
    case 'event': {
      const event = (EVENT_KINDS as readonly unknown[]).includes(raw.event) ? (raw.event as EventKind) : null;
      if (!event) {
        bad('.event');
        return null;
      }
      return { kind: 'event', event, happened: raw.happened !== false };
    }
    case 'tag': {
      const tag = typeof raw.tag === 'string' && TAG.test(raw.tag.trim()) ? raw.tag.trim() : null;
      if (!tag) {
        bad('.tag');
        return null;
      }
      return { kind: 'tag', tag, has: raw.has !== false };
    }
    default:
      bad('.kind');
      return null;
  }
}

/** The offer values a WhatsApp / SMS template may need (as in broadcasts): code, end date, store link. */
export const OFFER_KEYS = ['offer_code', 'offer_end_date', 'store_link'] as const;
function parseOffer(raw: unknown, bad: (path: string, code?: FieldProblem['code']) => void): Record<string, string> {
  const offer: Record<string, string> = {};
  if (raw === undefined || raw === null) return offer;
  if (!isObject(raw)) {
    bad('.offer');
    return offer;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!(OFFER_KEYS as readonly string[]).includes(key)) {
      bad(`.offer.${key}`);
      continue;
    }
    if (value === null || value === '') continue;
    const clean = typeof value === 'string' && value.trim().length <= 200 ? value.trim() : null;
    if (!clean || (key === 'store_link' && !/^https:\/\/[^\s<>"]{1,200}$/.test(clean))) bad(`.offer.${key}`);
    else offer[key] = clean;
  }
  return offer;
}

function parseConfig(type: NodeType, raw: Record<string, unknown>, bad: (path: string, code?: FieldProblem['code']) => void, strict: boolean): Record<string, unknown> {
  // A value left out or null is "to fill" (a draft may keep it so); anything else wrong is invalid.
  const required = (key: string, value: unknown) => {
    if (value === null || value === undefined) {
      const given = raw[key] !== undefined && raw[key] !== null && raw[key] !== '';
      if (strict || given) bad(`.${key}`, given ? 'field_invalid' : 'field_required');
      return false;
    }
    return true;
  };
  switch (type) {
    case 'send_email': {
      const templateId = isUuid(raw.templateId) ? raw.templateId : null;
      required('templateId', templateId);
      return { templateId };
    }
    case 'send_sms': {
      const templateId = isUuid(raw.templateId) ? raw.templateId : null;
      required('templateId', templateId);
      return { templateId, offer: parseOffer(raw.offer, bad) };
    }
    case 'send_whatsapp': {
      const template = typeof raw.template === 'string' && /^[a-z0-9_]{1,512}$/.test(raw.template) ? raw.template : null;
      const language = typeof raw.language === 'string' && /^[a-z]{2}(_[A-Z]{2})?$/.test(raw.language) ? raw.language : null;
      required('template', template);
      required('language', language);
      return { template, language, offer: parseOffer(raw.offer, bad) };
    }
    case 'send_push': {
      const title = text(raw.title, 60);
      const body = text(raw.body, 180);
      const url = raw.url === undefined || raw.url === null || raw.url === '' ? null : typeof raw.url === 'string' && /^https:\/\/[^\s<>"]{1,500}$/.test(raw.url) ? raw.url : undefined;
      const category = (PUSH_CATEGORIES as readonly unknown[]).includes(raw.category) ? raw.category : 'promotional';
      required('title', title);
      required('body', body);
      if (url === undefined) bad('.url');
      return { title, body, url: url ?? null, category };
    }
    case 'wait': {
      const mode = raw.mode === 'until' ? 'until' : 'duration';
      const quietHours = raw.quietHours !== false;
      if (mode === 'until') {
        const time = typeof raw.time === 'string' && TIME.test(raw.time) ? raw.time : null;
        required('time', time);
        return { mode, time, quietHours };
      }
      const unit = (['minutes', 'hours', 'days'] as const).find((value) => value === raw.unit) ?? 'days';
      const amount = int(raw.amount, 1, unit === 'minutes' ? 10_080 : unit === 'hours' ? 2_160 : 365);
      required('amount', amount);
      return { mode, amount, unit, quietHours };
    }
    case 'branch': {
      const condition = parseCondition(raw.condition, (path) => bad(`.condition${path}`));
      return { condition };
    }
    case 'update_field': {
      const field = typeof raw.field === 'string' && ((SETTABLE_FIELDS as readonly string[]).includes(raw.field) || CUSTOM.test(raw.field)) ? raw.field : null;
      const value = typeof raw.value === 'string' && raw.value.length <= 200 ? raw.value.trim() : null;
      required('field', field);
      required('value', value);
      if (field === 'language' && value && !['en', 'ar', 'hi'].includes(value)) bad('.value');
      return { field, value };
    }
    case 'tag': {
      const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && TAG.test(item.trim())).map((item) => item.trim()).slice(0, 10) : []);
      const add = list(raw.add);
      const remove = list(raw.remove);
      if (!add.length && !remove.length && (strict || raw.add !== undefined)) bad('.add', 'field_required');
      return { add, remove, rescore: raw.rescore !== false };
    }
    case 'list': {
      const listId = isUuid(raw.listId) ? raw.listId : null;
      required('listId', listId);
      return { listId, action: raw.action === 'remove' ? 'remove' : 'add' };
    }
    case 'lead_stage': {
      const status = (SETTABLE_LEAD_STATUSES as readonly unknown[]).includes(raw.status) ? raw.status : null;
      required('status', status);
      return { status };
    }
    case 'assign_owner': {
      const userId = isUuid(raw.userId) ? raw.userId : null;
      required('userId', userId);
      return { userId };
    }
    case 'create_task': {
      const title = text(raw.title, 200);
      const dueInDays = raw.dueInDays === undefined ? 1 : int(raw.dueInDays, 0, 60);
      const ownerId = raw.ownerId === undefined || raw.ownerId === null || raw.ownerId === '' ? null : isUuid(raw.ownerId) ? raw.ownerId : undefined;
      required('title', title);
      if (dueInDays === null) bad('.dueInDays');
      if (ownerId === undefined) bad('.ownerId');
      return { title, dueInDays: dueInDays ?? 1, ownerId: ownerId ?? null };
    }
    case 'notify': {
      const userId = isUuid(raw.userId) ? raw.userId : null;
      const note = raw.note === undefined || raw.note === null ? '' : typeof raw.note === 'string' && raw.note.length <= 300 ? raw.note.trim() : null;
      required('userId', userId);
      if (note === null) bad('.note');
      return { userId, note: note ?? '' };
    }
    case 'ad_audience': {
      const platform = (AD_PLATFORMS as readonly unknown[]).includes(raw.platform) ? raw.platform : null;
      const audience = text(raw.audience, 80);
      required('platform', platform);
      required('audience', audience);
      return { platform, audience, action: raw.action === 'remove' ? 'remove' : 'add' };
    }
    case 'webhook': {
      let url: string | null = null;
      if (typeof raw.url === 'string' && raw.url.length <= 500) {
        try {
          const parsed = new URL(raw.url);
          if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) url = parsed.toString();
        } catch {
          url = null;
        }
      }
      required('url', url);
      return { url };
    }
    case 'crm':
    case 'exit':
      return {};
  }
}

/** The step after `nodeId` (for a branch: on its yes / no side), or null at the end. */
export function nextNode(definition: Definition, nodeId: string, branch?: 'yes' | 'no'): string | null {
  return definition.edges.find((edge) => edge.from === nodeId && (branch ? edge.branch === branch : !edge.branch))?.to ?? null;
}

export function nodeOf(definition: Definition, nodeId: string): JourneyNode | null {
  return definition.nodes.find((node) => node.id === nodeId) ?? null;
}

/** Steps in reading order: depth first from the start, "yes" before "no" (the detail page's list). */
export function orderedNodes(definition: Definition): { node: JourneyNode; depth: number; branch: 'yes' | 'no' | null; parent: string | null }[] {
  const out: { node: JourneyNode; depth: number; branch: 'yes' | 'no' | null; parent: string | null }[] = [];
  const seen = new Set<string>();
  const visit = (id: string | null, depth: number, branch: 'yes' | 'no' | null, parent: string | null) => {
    while (id && !seen.has(id)) {
      const node = nodeOf(definition, id);
      if (!node) return;
      seen.add(id);
      out.push({ node, depth, branch, parent });
      if (node.type === 'branch') {
        visit(nextNode(definition, id, 'yes'), depth + 1, 'yes', id);
        visit(nextNode(definition, id, 'no'), depth + 1, 'no', id);
        return;
      }
      id = nextNode(definition, id);
      branch = null;
      parent = node.id;
    }
  };
  visit(definition.start, 0, null, null);
  for (const node of definition.nodes) if (!seen.has(node.id)) out.push({ node, depth: 0, branch: null, parent: null });
  return out;
}

/** M09-01: canvas spacing of laid-out steps (a step card is 240 wide). */
export const CANVAS_STEP = { x: 300, y: 150 } as const;

/**
 * M09-01: positions laid out from the paths (drafts made by a starter or the Journey agent): one
 * row per step, a branch's yes way to the left and no way to the right, steps no path reaches in
 * a column of their own on the right. Positions people moved on the canvas are never changed here.
 */
export function layoutDefinition(definition: Definition): Definition {
  const positions = new Map<string, { x: number; y: number }>();
  // How wide a path below a step is (in columns), so two branches never overlap.
  const width = (id: string | null, seen = new Set<string>()): number => {
    let widest = 1;
    while (id && !seen.has(id)) {
      seen.add(id);
      const node = nodeOf(definition, id);
      if (!node) break;
      if (node.type === 'branch') return Math.max(widest, width(nextNode(definition, id, 'yes'), seen) + width(nextNode(definition, id, 'no'), seen));
      id = nextNode(definition, id);
    }
    return widest;
  };
  const visit = (id: string | null, x: number, y: number) => {
    let row = y;
    while (id && !positions.has(id)) {
      positions.set(id, { x: Math.round(x), y: row });
      const node = nodeOf(definition, id);
      if (!node) return;
      if (node.type === 'branch') {
        const yes = nextNode(definition, id, 'yes');
        const no = nextNode(definition, id, 'no');
        const left = width(yes);
        const right = width(no);
        visit(yes, x - (right * CANVAS_STEP.x) / 2, row + CANVAS_STEP.y);
        visit(no, x + (left * CANVAS_STEP.x) / 2, row + CANVAS_STEP.y);
        return;
      }
      id = nextNode(definition, id);
      row += CANVAS_STEP.y;
    }
  };
  visit(definition.start, 0, 0);
  const maxX = Math.max(0, ...[...positions.values()].map((point) => point.x));
  let loose = 0;
  return { ...definition, nodes: definition.nodes.map((node) => ({ ...node, position: positions.get(node.id) ?? { x: maxX + CANVAS_STEP.x, y: loose++ * CANVAS_STEP.y } })) };
}

/** M09-01: the step a problem path is about ("definition.nodes.3.config.templateId" → the 4th step's id). */
export function problemNodeId(definition: Definition, field: string): string | null {
  const match = /^definition\.nodes\.(\d+)(\.|$)/.exec(field);
  if (!match) return null;
  return definition.nodes[Number(match[1])]?.id ?? null;
}

// ------------------------------------------------------------ conditions

/** What a condition needs to know about a contact (read by the engine). */
export type ContactFacts = {
  fields: Record<string, string | null>;
  tags: string[];
  consents: Record<string, string>;
  /** The highest score in any of the contact's scoring models. */
  score: number;
  /** Event kinds seen since the contact entered the journey. */
  events: Set<string>;
  /** M24-07: the person's M24 predictions (null without profiling consent or values). */
  predictions?: { clvBand: string | null; discountBand: string | null; bestChannel: string | null; nextStatus: string | null; nextInDays: number | null } | null;
};

export function evaluate(condition: Condition, facts: ContactFacts): boolean {
  switch (condition.kind) {
    case 'field': {
      const value = facts.fields[condition.field] ?? null;
      const given = (condition.value ?? '').toLowerCase();
      switch (condition.op) {
        case 'is_set':
          return value !== null && value !== '';
        case 'is_not_set':
          return value === null || value === '';
        case 'equals':
          return (value ?? '').toLowerCase() === given;
        case 'not_equals':
          return (value ?? '').toLowerCase() !== given;
        case 'contains':
          return (value ?? '').toLowerCase().includes(given);
      }
      return false;
    }
    case 'consent':
      return (facts.consents[condition.purpose] === 'given') === condition.given;
    case 'score':
      return condition.op === 'gte' ? facts.score >= condition.value : facts.score < condition.value;
    case 'event':
      return facts.events.has(condition.event) === condition.happened;
    case 'tag':
      return facts.tags.some((tag) => tag.toLowerCase() === condition.tag.toLowerCase()) === condition.has;
    case 'prediction': {
      const p = facts.predictions;
      if (!p) return false;
      switch (condition.measure) {
        case 'clv_band':
          return p.clvBand === condition.value;
        case 'discount_band':
          return p.discountBand === condition.value;
        case 'best_channel':
          return p.bestChannel === condition.value;
        case 'next_purchase':
          if (condition.value === 'overdue') return p.nextStatus === 'overdue';
          return p.nextStatus === 'upcoming' && p.nextInDays !== null && p.nextInDays <= (condition.value === 'due_7' ? 7 : 30);
      }
      return false;
    }
  }
}

// ------------------------------------------------------------ triggers

/** An outbox event as the trigger matcher sees it. */
export type TriggerEvent = { type: string; data: Record<string, unknown> };

/** Compares two decimal strings ("1499.50" ≥ "1000") without floats. */
export function amountAtLeast(amount: string, minimum: string): boolean {
  const [aw = '0', af = ''] = amount.split('.');
  const [bw = '0', bf = ''] = minimum.split('.');
  const scale = Math.max(af.length, bf.length, 1);
  return BigInt(aw + af.padEnd(scale, '0')) >= BigInt(bw + bf.padEnd(scale, '0'));
}

const MONEY_TEXT = /^\d{1,14}(\.\d{1,4})?$/;

/** Whether an outbox event starts this trigger (the contact is found separately). */
export function triggerMatches(trigger: Trigger, event: TriggerEvent): boolean {
  const summary = isObject(event.data.summary) ? event.data.summary : {};
  switch (trigger.kind) {
    case 'form_submitted':
      return event.type === 'form_submitted' && (!trigger.formId || summary.formId === trigger.formId);
    case 'page_visit':
      return event.type === 'page_visit' && (!trigger.pageId || summary.pageId === trigger.pageId);
    case 'segment_joined':
      return event.type === 'segment_joined' && summary.segmentId === trigger.segmentId;
    case 'lead_stage_changed': {
      if (event.type !== 'lead_stage_changed') return false;
      if (!trigger.stage) return true;
      const stageChanged = event.data.stage !== event.data.fromStage && event.data.stage === trigger.stage;
      const statusChanged = event.data.status !== event.data.fromStatus && event.data.status === trigger.stage;
      return stageChanged || statusChanged;
    }
    case 'event_registered':
    case 'event_waitlisted':
    case 'event_cancelled':
    case 'event_attended':
    case 'event_no_show':
      return event.type === trigger.kind && (!trigger.eventId || summary.eventId === trigger.eventId);
    case 'crm_stage_changed':
      return event.type === 'crm_stage_changed' && (!trigger.stage || String(event.data.stage ?? '').toLowerCase() === trigger.stage.toLowerCase());
    case 'score_changed': {
      if (event.type !== 'score_changed' || !trigger.atLeast) return false;
      const before = Number(event.data.before);
      const after = Number(event.data.after);
      return before < trigger.atLeast && after >= trigger.atLeast;
    }
    case 'purchase': {
      const fromFinance = event.type === 'finance_purchase';
      if (!fromFinance && event.type !== 'purchase') return false;
      if (trigger.source === 'finance' && !fromFinance) return false;
      if (trigger.source === 'manual' && fromFinance) return false;
      if (!trigger.minAmount) return true;
      const amount = String((fromFinance ? event.data.total : event.data.amount) ?? '');
      return MONEY_TEXT.test(amount) && amountAtLeast(amount, trigger.minAmount);
    }
    case 'email_opened':
    case 'email_clicked':
    case 'whatsapp_read':
    case 'whatsapp_clicked':
    case 'whatsapp_replied':
    case 'sms_replied':
      return event.type === trigger.kind;
    default:
      return false;
  }
}

/** Outbox event types that branches and goals count, by the kind they count as. */
export function eventKindOf(type: string): EventKind | null {
  if (type === 'finance_purchase') return 'purchase';
  return (EVENT_KINDS as readonly string[]).includes(type) ? (type as EventKind) : null;
}

// ------------------------------------------------------------ waits

/** "When a wait ends": a duration after `from`, or the next HH:MM (company time zone) after it. */
export function waitUntil(config: Record<string, unknown>, from: Date, timeZone: string): Date {
  if (config.mode === 'until' && typeof config.time === 'string') return nextLocalTime(from, config.time, timeZone);
  const amount = typeof config.amount === 'number' ? config.amount : 1;
  const unit = config.unit === 'minutes' ? 60_000 : config.unit === 'hours' ? 3_600_000 : 86_400_000;
  return new Date(from.getTime() + amount * unit);
}

/** The offset of `timeZone` from UTC at `at`, in minutes. */
export function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** YYYY-MM-DD of `at` in the time zone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The first moment after `from` when the wall clock in `timeZone` shows HH:MM. */
export function nextLocalTime(from: Date, time: string, timeZone: string): Date {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  for (let day = 0; day <= 2; day++) {
    const [y, m, d] = localDate(new Date(from.getTime() + day * 86_400_000), timeZone).split('-').map(Number) as [number, number, number];
    const guess = Date.UTC(y, m - 1, d, hours, minutes);
    const at = new Date(guess - zoneOffsetMinutes(new Date(guess), timeZone) * 60_000);
    if (at.getTime() > from.getTime()) return at;
  }
  return new Date(from.getTime() + 86_400_000);
}
