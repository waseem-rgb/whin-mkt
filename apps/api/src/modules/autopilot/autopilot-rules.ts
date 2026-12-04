// M17-01: Autopilot mode, the pure part (WD-218, WD-219).
//  - Modes: Autopilot, Guided (the default), Expert. A person's own mode, else the company default.
//    The mode changes what Home shows, never the data (R-MODE-2).
//  - The weekly plan is chosen from a CATALOGUE of actions built here from the company's figures
//    (aggregates only). The Strategist agent picks and orders them, writes the titles and the
//    "why", and gives a confidence; it cannot invent an action, a segment rule or a number.
//  - Approving an action only makes a segment or a DRAFT campaign (or notes an insight). Nothing
//    is sent, spent or published: a draft campaign still goes through its own approval, the
//    Compliance guard, consent and the sending gate before anything goes out.
import type { FieldProblem } from '../../errors/api-error.js';
import type { RuleDocument } from '../segments/segment-rules.js';

export const MODES = ['autopilot', 'guided', 'expert'] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (value: unknown): value is Mode => typeof value === 'string' && (MODES as readonly string[]).includes(value);

export const PROPOSAL_KINDS = ['segment', 'campaign', 'insight'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const UNDO_HOURS = 24;

const DAY_MS = 86_400_000;
export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The week (Monday to Sunday) that contains the local date. */
export function weekOfDate(date: string): { start: string; end: string } {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const start = shiftDate(date, -weekday);
  return { start, end: shiftDate(start, 6) };
}

/** The figures a plan is made from: counts only, never a person. */
export type PlanFacts = {
  contacts: number;
  emailMarketable: number;
  churnHigh: number;
  conversionHigh: number;
  churnSegment: string | null;
  conversionSegment: string | null;
  inactiveCustomers: number;
  detractors30: number;
  sendsWithoutSto30: number;
  /** Seasons and festivals starting within 21 days: { id, name (company language), start }. */
  upcoming: { id: string; name: string; start: string; days: number }[];
  today: string;
};

export type Candidate = {
  /** The catalogue action, e.g. "churn_segment". */
  action: string;
  kind: ProposalKind;
  /** The values approving uses. */
  detail: Record<string, unknown>;
  /** Why, as reason codes with numbers (texts in the Inbox type and on the web). */
  reasons: { code: string; params: Record<string, string | number> }[];
  /** The catalogue's own title (English), when the agent gives none. */
  title: string;
};

export const SEGMENT_NAMES = { churn: 'At risk of churn (high score)', conversion: 'Likely to buy (high score)' } as const;

export const scoreRules = (model: 'churn' | 'conversion'): RuleDocument => ({ version: 1, root: { op: 'and', rules: [{ type: 'score', model, band: ['high'] } as never] } });

/** The rules of a catalogue segment named in a proposal (older proposals carry only the name). */
export function catalogueSegmentRules(detail: Record<string, unknown>): RuleDocument | null {
  if (detail.segmentRules && typeof detail.segmentRules === 'object') return detail.segmentRules as RuleDocument;
  if (detail.segmentName === SEGMENT_NAMES.churn) return scoreRules('churn');
  if (detail.segmentName === SEGMENT_NAMES.conversion) return scoreRules('conversion');
  return null;
}

/**
 * CW-3: a catalogue segment is found by its RULES (company-wide, active), never by its name alone: a
 * segment someone made with the same name but other rules is not the audience the proposal describes.
 * $1: the rules as JSON.
 */
export const CATALOGUE_SEGMENT_SQL = `SELECT id, member_count FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND brand_id IS NULL AND rules = $1::jsonb ORDER BY created_at, id LIMIT 1`;
const inactiveRules = (): RuleDocument => ({
  version: 1,
  root: { op: 'and', rules: [{ type: 'event', event: 'purchase', did: true, lastDays: 730 }, { type: 'event', event: 'purchase', did: false, lastDays: 90 }] },
});

/** Every action that fits this week's figures, most useful first. */
export function catalogue(facts: PlanFacts): Candidate[] {
  const out: Candidate[] = [];
  if (facts.churnHigh > 0 && !facts.churnSegment) {
    out.push({ action: 'churn_segment', kind: 'segment', title: 'Make a segment of customers at risk of leaving', detail: { name: SEGMENT_NAMES.churn, description: 'Customers whose churn score is high (M17-03). Updated as scores change.', rules: scoreRules('churn'), marketableFor: ['email'] }, reasons: [{ code: 'autopilot_churn_high', params: { count: facts.churnHigh } }] });
  }
  if (facts.churnHigh > 0) {
    out.push({
      action: 'churn_winback',
      kind: 'campaign',
      title: 'Draft a win-back campaign for customers at risk',
      detail: { name: 'Win-back: customers at risk', objective: 'retention', channels: ['email'], segmentName: SEGMENT_NAMES.churn, segmentRules: scoreRules('churn'), startsOn: shiftDate(facts.today, 3), endsOn: shiftDate(facts.today, 17), message: 'We miss you: a thank-you offer for our regular customers.' },
      reasons: [{ code: 'autopilot_churn_high', params: { count: facts.churnHigh } }],
    });
  }
  if (facts.conversionHigh > 0 && !facts.conversionSegment) {
    out.push({ action: 'hot_leads_segment', kind: 'segment', title: 'Make a segment of leads likely to buy', detail: { name: SEGMENT_NAMES.conversion, description: 'Open leads whose conversion score is high (M17-03).', rules: scoreRules('conversion'), marketableFor: ['email'] }, reasons: [{ code: 'autopilot_conversion_high', params: { count: facts.conversionHigh } }] });
  }
  for (const season of facts.upcoming.slice(0, 1)) {
    out.push({
      action: 'season_campaign',
      kind: 'campaign',
      title: `Draft a ${season.name} campaign`,
      detail: { name: `${season.name} campaign`, objective: 'sales', channels: ['email', 'whatsapp'], segmentName: null, startsOn: shiftDate(season.start, -Math.min(7, season.days)), endsOn: season.start, message: `${season.name} offers for our customers.` },
      reasons: [{ code: 'autopilot_season', params: { season: season.name, days: season.days } }],
    });
  }
  if (facts.inactiveCustomers >= 5) {
    out.push({ action: 'inactive_segment', kind: 'segment', title: 'Make a segment of customers who stopped buying', detail: { name: 'Customers with no purchase in 90 days', description: 'Bought in the last two years, but not in the last 90 days.', rules: inactiveRules(), marketableFor: ['email'] }, reasons: [{ code: 'autopilot_inactive', params: { count: facts.inactiveCustomers } }] });
  }
  if (facts.detractors30 > 0) {
    out.push({ action: 'detractor_calls', kind: 'insight', title: 'Call back unhappy customers', detail: { link: 'surveys' }, reasons: [{ code: 'autopilot_detractors', params: { count: facts.detractors30 } }] });
  }
  if (facts.sendsWithoutSto30 > 0) {
    out.push({ action: 'use_send_time', kind: 'insight', title: 'Use send-time optimisation on your next emails', detail: { link: 'sendTimes' }, reasons: [{ code: 'autopilot_sto_unused', params: { count: facts.sendsWithoutSto30 } }] });
  }
  if (!out.some((item) => item.kind === 'campaign')) {
    out.push({
      action: 'newsletter',
      kind: 'campaign',
      title: 'Draft this week’s newsletter',
      detail: { name: `Newsletter ${facts.today}`, objective: 'awareness', channels: ['email'], segmentName: null, startsOn: shiftDate(facts.today, 2), endsOn: shiftDate(facts.today, 9), message: 'News and picks of the week.' },
      reasons: [{ code: 'autopilot_keep_in_touch', params: { count: facts.emailMarketable } }],
    });
  }
  return out;
}

/** The agent's answer: which catalogue actions, in what order, with its words. Anything else is dropped. */
export function readPlanAnswer(value: unknown, candidates: Candidate[], max: number): { summary: string; picks: { action: string; title: string; why: string; confidence: number }[]; confidence: number } | null {
  const answer = value as { summary?: unknown; items?: unknown; confidence?: unknown } | null;
  if (!answer || typeof answer.summary !== 'string' || !Array.isArray(answer.items)) return null;
  const known = new Set(candidates.map((candidate) => candidate.action));
  const seen = new Set<string>();
  const picks: { action: string; title: string; why: string; confidence: number }[] = [];
  for (const raw of answer.items as { action?: unknown; title?: unknown; why?: unknown; confidence?: unknown }[]) {
    if (picks.length >= max) break;
    if (typeof raw?.action !== 'string' || !known.has(raw.action) || seen.has(raw.action)) continue;
    seen.add(raw.action);
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 200) : candidates.find((one) => one.action === raw.action)!.title;
    const why = typeof raw.why === 'string' ? raw.why.trim().slice(0, 500) : '';
    const confidence = typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1 ? raw.confidence : 0.6;
    picks.push({ action: raw.action, title, why, confidence });
  }
  const confidence = typeof answer.confidence === 'number' && answer.confidence >= 0 && answer.confidence <= 1 ? answer.confidence : 0.6;
  return { summary: answer.summary.trim().slice(0, 1500), picks, confidence };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CAMPAIGN_CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'ads'];

/** An edit before approving: only the proposal's own values, checked. */
export function readEdit(kind: ProposalKind, detail: Record<string, unknown>, body: Record<string, unknown>, problems: FieldProblem[]): { title?: string; detail: Record<string, unknown> } {
  const next = { ...detail };
  let title: string | undefined;
  const text = (field: string, max: number) => {
    const value = body[field];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
      problems.push({ field, code: 'field_invalid' });
      return undefined;
    }
    return value.trim();
  };
  title = text('title', 200);
  if (kind === 'insight') return { title, detail: next };
  const name = text('name', 120);
  if (name !== undefined) next.name = name;
  if (kind === 'segment') {
    if (body.description !== undefined) {
      if (typeof body.description !== 'string' || body.description.length > 500) problems.push({ field: 'description', code: 'field_invalid' });
      else next.description = body.description.trim();
    }
    return { title, detail: next };
  }
  const message = body.message;
  if (message !== undefined) {
    if (typeof message !== 'string' || message.length > 2000) problems.push({ field: 'message', code: 'field_invalid' });
    else next.message = message;
  }
  if (body.channels !== undefined) {
    const channels = body.channels;
    if (!Array.isArray(channels) || !channels.length || !channels.every((one) => typeof one === 'string' && CAMPAIGN_CHANNELS.includes(one))) problems.push({ field: 'channels', code: 'invalid_choice' });
    else next.channels = [...new Set(channels as string[])];
  }
  for (const field of ['startsOn', 'endsOn'] as const) {
    if (body[field] === undefined) continue;
    const value = body[field];
    if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) problems.push({ field, code: 'field_invalid' });
    else next[field] = value;
  }
  if (typeof next.startsOn === 'string' && typeof next.endsOn === 'string' && next.startsOn > next.endsOn) problems.push({ field: 'endsOn', code: 'field_invalid' });
  return { title, detail: next };
}
