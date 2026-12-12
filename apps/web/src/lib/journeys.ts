// M09-02, M09-03, M09-04: journeys as the API sends them, and the helpers the screens share. A
// definition is canvas-ready (nodes with positions, edges with yes / no for branches); the form-based
// step editor lays out only new steps; the canvas (M09-01) lets people move them.
import type { IconName, Tone } from '@whinora/whin-ui';

export type JourneyStatus = 'draft' | 'live' | 'paused' | 'stopped';
export type EnrolmentStatus = 'active' | 'completed' | 'goal_met' | 'exited' | 'stopped';
export type StepStatus = 'pending' | 'running' | 'done' | 'blocked' | 'skipped' | 'failed';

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
  // M14-04: event triggers (optionally for one event).
  'event_registered',
  'event_waitlisted',
  'event_cancelled',
  'event_attended',
  'event_no_show',
  'date',
  'manual',
] as const;
export const EVENT_TRIGGER_KINDS: readonly TriggerKind[] = ['event_registered', 'event_waitlisted', 'event_cancelled', 'event_attended', 'event_no_show'];
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export const NODE_TYPES = ['send_email', 'send_whatsapp', 'send_sms', 'send_push', 'wait', 'branch', 'update_field', 'tag', 'list', 'lead_stage', 'assign_owner', 'create_task', 'notify', 'crm', 'ad_audience', 'webhook', 'exit'] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const EVENT_KINDS = ['email_opened', 'email_clicked', 'whatsapp_read', 'whatsapp_clicked', 'whatsapp_replied', 'sms_replied', 'form_submitted', 'page_visit', 'purchase'] as const;
export const LEAD_STAGES = ['mql', 'sql', 'working', 'qualified', 'won', 'lost'] as const;
export const SETTABLE_LEAD_STATUSES = ['working', 'qualified', 'lost'] as const;
export const CONSENT_PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
export const CONTACT_FIELDS = ['city', 'country', 'language', 'company_name', 'source'] as const;
export const SETTABLE_FIELDS = ['city', 'company_name', 'language'] as const;
export const AD_PLATFORMS = ['meta', 'google', 'linkedin'] as const;
export const PUSH_CATEGORIES = ['promotional', 'transactional', 'service'] as const;
export const CONDITION_KINDS = ['event', 'consent', 'field', 'score', 'tag', 'prediction'] as const;
/** M24-07: what a prediction condition may test, and its values. */
export const PREDICTION_VALUES = { clv_band: ['top', 'middle', 'low'], discount_band: ['high', 'medium', 'low'], best_channel: ['email', 'whatsapp', 'sms', 'push'], next_purchase: ['due_7', 'due_30', 'overdue'] } as const;

export type Condition =
  | { kind: 'field'; field: string; op: 'equals' | 'not_equals' | 'contains' | 'is_set' | 'is_not_set'; value?: string }
  | { kind: 'consent'; purpose: string; given: boolean }
  | { kind: 'score'; op: 'gte' | 'lt'; value: number }
  | { kind: 'event'; event: string; happened: boolean }
  | { kind: 'tag'; tag: string; has: boolean }
  | { kind: 'prediction'; measure: keyof typeof PREDICTION_VALUES; value: string };

export type Trigger = { kind: TriggerKind; formId?: string | null; pageId?: string | null; segmentId?: string | null; stage?: string | null; atLeast?: number | null; source?: 'any' | 'finance' | 'manual'; minAmount?: string | null; field?: string | null; offsetDays?: number; time?: string; eventId?: string | null };
export type Entry = { reEntry: 'never' | 'after_exit' | 'after_days'; days?: number };
export type JourneyNode = { id: string; type: NodeType; position: { x: number; y: number }; config: Record<string, unknown> };
export type JourneyEdge = { from: string; to: string; branch?: 'yes' | 'no' };
export type Definition = { trigger: Trigger; entry: Entry; goal: { condition: Condition } | null; start: string | null; nodes: JourneyNode[]; edges: JourneyEdge[] };

export type Counts = { active: number; completed: number; goalMet: number; total: number };
export type JourneySummary = {
  id: string;
  name: string;
  description: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  status: JourneyStatus;
  liveVersion: number | null;
  latestVersion: number;
  trigger: Trigger;
  steps: number;
  counts: Counts;
  updatedAt: string;
  activatedAt: string | null;
  origin: JourneyOrigin;
};
export type StepStats = { reached: number; waiting: number; done: number; blocked: number; skipped: number; failed: number; outcomes: { outcome: string; count: number }[] };
export type JourneyDetail = JourneySummary & {
  version: number;
  published: boolean;
  definition: Definition;
  steps: { node: JourneyNode; depth: number; branch: 'yes' | 'no' | null; parent: string | null; stats: StepStats }[];
  versions: { version: number; publishedAt: string | null; createdBy: string; createdAt: string; enrolments: number }[];
  triggerLog: { id: string; outcome: string; at: string; event: string; version: number | null; contact: { id: string; name: string } | null }[];
  api: { enabled: boolean; last4: string | null; url: string };
  createdBy: string;
  canEdit: boolean;
  canActivate: boolean;
  canEnrol: boolean;
  originDetail: OriginDetail | null;
};
/** M09-05, M09-06: where a draft came from, its notes per step and what is left to fill. */
export type JourneyOrigin = 'blank' | 'starter' | 'ai';
export type OriginDetail = {
  starter?: string;
  language?: string;
  runId?: string;
  agent?: string;
  prompt?: string;
  explanation?: string;
  confidence?: string;
  reasons?: string[];
  warnings?: string[];
  steps?: Record<string, string>;
  categories?: Record<string, 'marketing' | 'service'>;
  fill?: string[];
};
/** POST /v1/journeys/:id/check: what stops the journey going live, each on its step when it has one. */
export type CheckProblem = { field: string; code: string; message: string; nodeId: string | null };
export type CheckResult = { ready: boolean; problems: CheckProblem[] };
/** M09-06: a starter journey of the company's country pack. */
export type Starter = {
  key: string;
  name: string;
  summary: string;
  expected: string;
  fill: string[];
  trigger: TriggerKind;
  steps: { type: NodeType; category: 'marketing' | 'service' | null }[];
  marketing: number;
  service: number;
  season: { name: string; startsOn: string; endsOn: string; approximate: boolean } | null;
  sendTime: { time: string; window: string } | null;
  needsFinance: boolean;
  available: boolean;
};
export type StarterList = { country: string; financeLinked: boolean; canCreate: boolean; items: Starter[] };
/** M09-05: POST /v1/journeys/draft answers the saved draft and the AI chip's facts. */
export type JourneyDraftResult = { journeyId: string; runId: string; confidence: string; reasons: string[]; warnings: string[]; toFill: { field: string; code: string; nodeId: string | null }[]; journey: JourneyDetail };
export type Enrolment = { id: string; contact: { id: string; name: string }; status: EnrolmentStatus; version: number; currentNode: string | null; nextDueAt: string | null; source: string; enteredAt: string; finishedAt: string | null; exitReason: string | null };
export type RunLog = Omit<Enrolment, 'currentNode' | 'nextDueAt'> & {
  steps: { id: string; nodeId: string; type: NodeType; status: StepStatus; outcome: string | null; attempts: number; dueAt: string; finishedAt: string | null; detail: Record<string, unknown>; message: { channel: string; status: string; template: string | null; reasons: string[] } | null }[];
  canSkipWait: boolean;
};
export type JourneyOptions = {
  brands: { id: string; name: string }[];
  /** personal: an email template that uses personal variables (journeys send their fallbacks). */
  templates: { id: string; brandId: string; name: string; channel: 'email' | 'sms'; category: string; personal?: boolean }[];
  whatsapp: { brandId: string; name: string; language: string; category: string; label: string }[];
  forms: { id: string; brandId: string; name: string }[];
  pages: { id: string; brandId: string; name: string }[];
  segments: { id: string; brandId: string | null; name: string }[];
  lists: { id: string; brandId: string | null; name: string }[];
  members: { id: string; name: string }[];
  dateFields: { key: string; label: string }[];
  customFields: { key: string; label: string; type: string }[];
  campaigns: { id: string; name: string; brandId: string | null }[];
  /** M14-04: the brands' events, for the event triggers. */
  events?: { id: string; brandId: string; name: string }[];
  /** M24-07: prediction conditions need scores:view (false: offered greyed out). */
  predictions?: boolean;
};
export type JourneySettings = { capMessages: number; capDays: number; webhookHosts: string[]; webhookSecretLast4: string | null; updatedBy: string | null; updatedAt: string | null; canEdit: boolean };
export type TestResult = {
  contact: { id: string; name: string };
  version: number;
  entry: string;
  /** Branches count what the contact did since this time (their real entry); null: never entered. */
  factsSince: string | null;
  goalMetNow: boolean;
  path: { nodeId: string; type: NodeType; result: string; at: string; reasons: { code: string; outcome: string; message: string }[]; movedToWindow?: boolean; ifNothing?: 'yes' | 'no' }[];
};

export const STATUS_TONE: Record<JourneyStatus, Tone> = { draft: 'neutral', live: 'success', paused: 'warning', stopped: 'neutral' };
export const ENROLMENT_TONE: Record<EnrolmentStatus, Tone> = { active: 'info', completed: 'success', goal_met: 'success', exited: 'neutral', stopped: 'neutral' };
export const STEP_TONE: Record<StepStatus, Tone> = { pending: 'info', running: 'info', done: 'success', blocked: 'warning', skipped: 'neutral', failed: 'error' };

export const NODE_ICON: Record<NodeType, IconName> = {
  send_email: 'mail',
  send_whatsapp: 'comment',
  send_sms: 'phone',
  send_push: 'bell',
  wait: 'clock',
  branch: 'split',
  update_field: 'edit',
  tag: 'list',
  list: 'list',
  lead_stage: 'up',
  assign_owner: 'person',
  create_task: 'check',
  notify: 'bell-ring',
  crm: 'external',
  ad_audience: 'announce',
  webhook: 'delivery',
  exit: 'close',
};
export const TRIGGER_ICON: Record<TriggerKind, IconName> = {
  form_submitted: 'document',
  page_visit: 'view',
  segment_joined: 'customers',
  lead_stage_changed: 'up',
  score_changed: 'percent',
  email_opened: 'mail',
  email_clicked: 'mail',
  whatsapp_read: 'comment',
  whatsapp_clicked: 'comment',
  whatsapp_replied: 'comment',
  sms_replied: 'phone',
  purchase: 'invoices',
  crm_stage_changed: 'external',
  event_registered: 'calendar',
  event_waitlisted: 'clock',
  event_cancelled: 'close',
  event_attended: 'check',
  event_no_show: 'person',
  date: 'calendar',
  manual: 'person',
};

/** The camelCase form of a code, for message keys ("goal_met" → "goalMet"; "compliance:consent_missing" → "consentMissing"). */
export function camel(code: string): string {
  return code.replace(/^compliance:/, '').replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

export function emptyDefinition(): Definition {
  return { trigger: { kind: 'manual' }, entry: { reEntry: 'never' }, goal: null, start: null, nodes: [], edges: [] };
}

/** Default settings of a new step of a type. */
export function defaultConfig(type: NodeType): Record<string, unknown> {
  switch (type) {
    case 'wait':
      return { mode: 'duration', amount: 1, unit: 'days', quietHours: true };
    case 'branch':
      return { condition: { kind: 'event', event: 'email_opened', happened: true } };
    case 'tag':
      return { add: [], remove: [], rescore: true };
    case 'list':
      return { listId: null, action: 'add' };
    case 'create_task':
      return { title: '', dueInDays: 1, ownerId: null };
    case 'notify':
      return { userId: null, note: '' };
    case 'send_push':
      return { title: '', body: '', url: null, category: 'promotional' };
    case 'ad_audience':
      return { platform: 'meta', audience: '', action: 'add' };
    default:
      return {};
  }
}

/** A new step id that the definition does not use yet. */
export function newNodeId(definition: Definition, type: NodeType): string {
  const base = type.replace(/_/g, '-').slice(0, 30);
  for (let n = 1; ; n++) {
    const id = `${base}-${n}`;
    if (!definition.nodes.some((node) => node.id === id)) return id;
  }
}

/** The step after `id` (a branch: on its yes / no side). */
export function nextOf(definition: Definition, id: string, branch?: 'yes' | 'no'): string | null {
  return definition.edges.find((edge) => edge.from === id && (branch ? edge.branch === branch : !edge.branch))?.to ?? null;
}

/** Positions laid out from the paths (canvas-ready): rows by depth, branches side by side. */
export function layout(definition: Definition): Definition {
  const positions = new Map<string, { x: number; y: number }>();
  const visit = (id: string | null, x: number, y: number, spread: number) => {
    let row = y;
    while (id && !positions.has(id)) {
      positions.set(id, { x, y: row });
      const node = definition.nodes.find((item) => item.id === id);
      if (!node) return;
      if (node.type === 'branch') {
        visit(nextOf(definition, id, 'yes'), x - spread, row + 140, spread / 2);
        visit(nextOf(definition, id, 'no'), x + spread, row + 140, spread / 2);
        return;
      }
      id = nextOf(definition, id);
      row += 140;
    }
  };
  visit(definition.start, 0, 0, 240);
  let loose = 0;
  return {
    ...definition,
    nodes: definition.nodes.map((node) => ({ ...node, position: positions.get(node.id) ?? { x: 480, y: loose++ * 140 } })),
  };
}

/** Positions of steps that had one before are kept; new or unplaced steps are laid out (M09-01). */
export function keepPositions(definition: Definition, placed: ReadonlySet<string>): Definition {
  const laid = layout(definition);
  return { ...definition, nodes: definition.nodes.map((node, index) => (placed.has(node.id) ? node : laid.nodes[index]!)) };
}

/** The steps that already have a place: all of them, unless every step sits on the same spot (never laid out). */
export function placedIds(definition: Definition): Set<string> {
  const spots = new Set(definition.nodes.map((node) => `${node.position.x},${node.position.y}`));
  return new Set(definition.nodes.length > 1 && spots.size === 1 ? [] : definition.nodes.map((node) => node.id));
}

/** The text for a key, or the code in plain words when there is none (an outcome a later story added). */
export function textOr(t: (key: never) => string, key: string, code: string): string {
  const text = (t as (key: string) => string)(key);
  return text === key ? code.replace(/_/g, ' ') : text;
}
