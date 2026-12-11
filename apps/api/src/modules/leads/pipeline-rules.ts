// M08-05: the rules of the built-in lead pipeline, with no database (unit-tested in
// pipeline-rules.test.ts). A lead moves new → MQL → SQL; an SQL waits for the sales owner (pending)
// until accepted or rejected (with a reason); an accepted lead is won or lost (lost: with a reason).
// Owner rules pick who gets a new lead (first rule that matches; a named person or round robin
// among chosen members), else the fallback owner. SLA hours come from the source, then the stage,
// then the company default.
import { ApiError, type FieldProblem } from '../../errors/api-error.js';

export const STAGES = ['new', 'mql', 'sql'] as const;
export type Stage = (typeof STAGES)[number];
export const SALES_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type SalesStatus = (typeof SALES_STATUSES)[number];
/** The board's columns, in order. */
export const COLUMNS = ['new', 'mql', 'sql', 'accepted', 'won', 'lost', 'rejected'] as const;
export type Column = (typeof COLUMNS)[number];
export const OPEN_STATUSES = ['new', 'working', 'qualified'] as const;

/** Every lead source code a lead can carry (the inbox filter). Wired now: form, whatsapp, webhook, zapier, make, csv, score, conversation, manual. */
export const SOURCES = [
  'form',
  'webhook',
  'zapier',
  'make',
  'csv',
  'whatsapp',
  'conversation',
  'score',
  'manual',
  // The seams for waves 3–5 (registered so filters, SLA hours and owner rules can name them now).
  'landing_page',
  'ad_meta',
  'ad_google',
  'ad_linkedin',
  'directory',
  'click_to_whatsapp',
  'missed_call',
  // M18-02: a prospect from the Google Maps business finder.
  'business_finder',
  'website_chat',
  // M08-07: one source per lead site ('directory' is "Other directory").
  'site_indiamart',
  'site_justdial',
  'site_sulekha',
  'site_ninetynineacres',
  'site_magicbricks',
  'site_housing',
  'site_bayut',
  'site_propertyfinder',
  'site_dubizzle',
  // M12-03: a comment, direct message or mention turned into a lead from the social inbox.
  'social',
  // M20-09: key 1 on a voice call ("call me back").
  'voice_ivr',
] as const;
export type LeadSource = (typeof SOURCES)[number];

export type LeadState = { stage: Stage; status: string; salesStatus: SalesStatus | null };

export function columnOf(lead: LeadState): Column {
  if (lead.status === 'won') return 'won';
  if (lead.status === 'lost') return 'lost';
  if (lead.status === 'rejected' || lead.salesStatus === 'rejected') return 'rejected';
  if (lead.stage === 'sql') return lead.salesStatus === 'accepted' ? 'accepted' : 'sql';
  return lead.stage;
}

export const ACTIONS = ['hand_off', 'accept', 'reject', 'won', 'lost', 'mark_mql'] as const;
export type Action = (typeof ACTIONS)[number];

/** What an action changes, or the reason it is refused (409 lead_move_not_allowed). */
export function applyAction(lead: LeadState, action: Action, reason: string | null): { stage: Stage; status: string; salesStatus: SalesStatus | null; reason: string | null } {
  const open = (OPEN_STATUSES as readonly string[]).includes(lead.status);
  const refuse = () => {
    throw new ApiError(409, 'lead_move_not_allowed');
  };
  const needReason = () => {
    if (!reason) throw ApiError.invalidFields([{ field: 'reason', code: 'field_required' }]);
  };
  if (!open) refuse();
  switch (action) {
    case 'mark_mql':
      if (lead.stage !== 'new') refuse();
      return { stage: 'mql', status: lead.status, salesStatus: null, reason: null };
    case 'hand_off':
      if (lead.stage === 'sql') refuse();
      return { stage: 'sql', status: 'qualified', salesStatus: 'pending', reason: null };
    case 'accept':
      if (lead.stage !== 'sql' || lead.salesStatus !== 'pending') refuse();
      return { stage: 'sql', status: 'qualified', salesStatus: 'accepted', reason: null };
    case 'reject':
      if (lead.stage !== 'sql' || lead.salesStatus !== 'pending') refuse();
      needReason();
      return { stage: 'sql', status: 'rejected', salesStatus: 'rejected', reason };
    case 'won':
      if (lead.stage !== 'sql' || lead.salesStatus !== 'accepted') refuse();
      return { stage: 'sql', status: 'won', salesStatus: 'accepted', reason: null };
    case 'lost':
      needReason();
      return { stage: lead.stage, status: 'lost', salesStatus: lead.salesStatus, reason };
  }
}

/** The action a drag on the board to `column` means (null: not a move a person makes). */
export function actionForColumn(column: Column): Action | null {
  const map: Partial<Record<Column, Action>> = { mql: 'mark_mql', sql: 'hand_off', accepted: 'accept', rejected: 'reject', won: 'won', lost: 'lost' };
  return map[column] ?? null;
}

// ------------------------------------------------------------------ owner rules

export type OwnerRule = {
  id: string;
  name: string;
  match: { brandIds?: string[]; countries?: string[]; cities?: string[]; sources?: string[] };
  assign: { kind: 'user'; userId: string } | { kind: 'round_robin'; userIds: string[] };
};
export type LeadFacts = { brandId: string; country: string | null; city: string | null; source: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stringList(value: unknown, field: string, problems: FieldProblem[], test: (item: string) => boolean, max = 50): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > max || !value.every((item) => typeof item === 'string' && test(item))) {
    problems.push({ field, code: 'field_invalid' });
    return undefined;
  }
  return value.length ? [...new Set(value as string[])] : undefined;
}

/** Checks the owner rules a person saved (at most 20; ids, names, matches, people). */
export function readOwnerRules(value: unknown, members: ReadonlySet<string>): OwnerRule[] {
  if (!Array.isArray(value) || value.length > 20) throw ApiError.invalidFields([{ field: 'ownerRules', code: 'field_invalid' }]);
  const problems: FieldProblem[] = [];
  const rules: OwnerRule[] = value.map((raw, index) => {
    const at = `ownerRules.${index}`;
    const rule = (raw ?? {}) as Record<string, unknown>;
    const id = typeof rule.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(rule.id) ? rule.id : `rule-${index + 1}`;
    const name = typeof rule.name === 'string' && rule.name.trim() ? rule.name.trim().slice(0, 80) : `Rule ${index + 1}`;
    const match = (rule.match ?? {}) as Record<string, unknown>;
    const out: OwnerRule['match'] = {};
    const brandIds = stringList(match.brandIds, `${at}.match.brandIds`, problems, (item) => UUID.test(item));
    const countries = stringList(match.countries, `${at}.match.countries`, problems, (item) => /^[A-Z]{2}$/.test(item));
    const cities = stringList(match.cities, `${at}.match.cities`, problems, (item) => item.trim().length > 0 && item.length <= 80);
    const sources = stringList(match.sources, `${at}.match.sources`, problems, (item) => (SOURCES as readonly string[]).includes(item));
    if (brandIds) out.brandIds = brandIds;
    if (countries) out.countries = countries;
    if (cities) out.cities = cities.map((city) => city.trim());
    if (sources) out.sources = sources;
    const assign = (rule.assign ?? {}) as Record<string, unknown>;
    if (assign.kind === 'user' && typeof assign.userId === 'string' && members.has(assign.userId)) return { id, name, match: out, assign: { kind: 'user', userId: assign.userId } };
    if (assign.kind === 'round_robin' && Array.isArray(assign.userIds) && assign.userIds.length >= 1 && assign.userIds.length <= 20 && assign.userIds.every((user) => typeof user === 'string' && members.has(user))) {
      return { id, name, match: out, assign: { kind: 'round_robin', userIds: [...new Set(assign.userIds as string[])] } };
    }
    problems.push({ field: `${at}.assign`, code: 'invalid_choice' });
    return { id, name, match: out, assign: { kind: 'user', userId: '' } };
  });
  if (new Set(rules.map((rule) => rule.id)).size !== rules.length) problems.push({ field: 'ownerRules', code: 'field_invalid' });
  if (problems.length) throw ApiError.invalidFields(problems);
  return rules;
}

export function ruleMatches(rule: OwnerRule, lead: LeadFacts): boolean {
  const { brandIds, countries, cities, sources } = rule.match;
  if (brandIds && !brandIds.includes(lead.brandId)) return false;
  if (countries && (!lead.country || !countries.includes(lead.country))) return false;
  if (cities && (!lead.city || !cities.some((city) => city.toLowerCase() === lead.city!.trim().toLowerCase()))) return false;
  if (sources && !sources.includes(lead.source)) return false;
  return true;
}

/**
 * The owner of a new lead: the first matching rule (round robin: the next of its people, skipping
 * those who left), else the fallback owner. `counts` is each round-robin rule's handed-out count.
 */
export function pickOwner(rules: readonly OwnerRule[], fallback: string | null, lead: LeadFacts, counts: Record<string, number>, active: ReadonlySet<string>): { userId: string | null; ruleId: string | null; counts: Record<string, number> } {
  for (const rule of rules) {
    if (!ruleMatches(rule, lead)) continue;
    if (rule.assign.kind === 'user') {
      if (active.has(rule.assign.userId)) return { userId: rule.assign.userId, ruleId: rule.id, counts };
      continue;
    }
    const people = rule.assign.userIds.filter((user) => active.has(user));
    if (!people.length) continue;
    const handed = counts[rule.id] ?? 0;
    return { userId: people[handed % people.length]!, ruleId: rule.id, counts: { ...counts, [rule.id]: handed + 1 } };
  }
  return { userId: fallback && active.has(fallback) ? fallback : null, ruleId: null, counts };
}

// ------------------------------------------------------------------ SLA

export type SlaSettings = { default: number; stage?: Partial<Record<Stage, number>>; source?: Record<string, number> };
export const SLA_MAX_HOURS = 720;

const hoursOk = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0.25 && value <= SLA_MAX_HOURS;

export function readSla(value: unknown): SlaSettings {
  const raw = (value ?? {}) as Record<string, unknown>;
  const problems: FieldProblem[] = [];
  if (!hoursOk(raw.default)) problems.push({ field: 'sla.default', code: 'field_invalid' });
  const out: SlaSettings = { default: hoursOk(raw.default) ? raw.default : 24 };
  for (const key of ['stage', 'source'] as const) {
    const group = raw[key];
    if (group === undefined || group === null) continue;
    if (typeof group !== 'object' || Array.isArray(group)) {
      problems.push({ field: `sla.${key}`, code: 'field_invalid' });
      continue;
    }
    const allowed: readonly string[] = key === 'stage' ? STAGES : SOURCES;
    const entries: [string, number][] = [];
    for (const [name, hours] of Object.entries(group as Record<string, unknown>)) {
      if (!allowed.includes(name) || !hoursOk(hours)) problems.push({ field: `sla.${key}.${name}`, code: 'field_invalid' });
      else entries.push([name, hours]);
    }
    if (entries.length) (out as Record<string, unknown>)[key] = Object.fromEntries(entries);
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

/** Hours the owner has to contact a lead: its source's, else its stage's, else the default. */
export function slaHours(sla: SlaSettings, stage: Stage, source: string): number {
  return sla.source?.[source] ?? sla.stage?.[stage] ?? sla.default;
}

export function slaDue(sla: SlaSettings, stage: Stage, source: string, from: Date): Date {
  return new Date(from.getTime() + slaHours(sla, stage, source) * 3_600_000);
}

/** The timer the inbox shows: minutes left (negative: overdue), or null when contacted / closed. */
export function slaState(lead: { contactedAt: Date | null; slaDueAt: Date | null; open: boolean }, now: Date): { state: 'met' | 'running' | 'due_soon' | 'breached' | 'none'; minutesLeft: number | null } {
  if (lead.contactedAt) return { state: 'met', minutesLeft: null };
  if (!lead.open || !lead.slaDueAt) return { state: 'none', minutesLeft: null };
  const minutes = Math.floor((lead.slaDueAt.getTime() - now.getTime()) / 60_000);
  return { state: minutes < 0 ? 'breached' : minutes <= 60 ? 'due_soon' : 'running', minutesLeft: minutes };
}

// ------------------------------------------------------------------ automatic hand-off

export type AutoHandoff = { enabled: boolean; conditions: { field: 'source' | 'brand' | 'consent_basis' | 'country'; values: string[] }[] };
const CONDITION_FIELDS = ['source', 'brand', 'consent_basis', 'country'] as const;

export function readAutoHandoff(value: unknown): AutoHandoff {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (typeof raw.enabled !== 'boolean') throw ApiError.invalidFields([{ field: 'autoHandoff.enabled', code: 'field_invalid' }]);
  const conditions = raw.conditions ?? [];
  if (!Array.isArray(conditions) || conditions.length > 10) throw ApiError.invalidFields([{ field: 'autoHandoff.conditions', code: 'field_invalid' }]);
  return {
    enabled: raw.enabled,
    conditions: conditions.map((item, index) => {
      const condition = (item ?? {}) as Record<string, unknown>;
      const values = condition.values;
      if (!(CONDITION_FIELDS as readonly unknown[]).includes(condition.field) || !Array.isArray(values) || !values.length || values.length > 50 || !values.every((v) => typeof v === 'string' && v.length <= 80)) {
        throw ApiError.invalidFields([{ field: `autoHandoff.conditions.${index}`, code: 'field_invalid' }]);
      }
      return { field: condition.field as AutoHandoff['conditions'][number]['field'], values: [...new Set(values as string[])] };
    }),
  };
}

/** Whether a lead that just became MQL goes to sales by itself: on, and every condition met. */
export function autoHandoffApplies(rule: AutoHandoff, lead: { source: string; brandId: string; consentBasis: string; country: string | null }): boolean {
  if (!rule.enabled) return false;
  return rule.conditions.every((condition) => {
    const value = condition.field === 'source' ? lead.source : condition.field === 'brand' ? lead.brandId : condition.field === 'consent_basis' ? lead.consentBasis : (lead.country ?? '');
    return condition.values.includes(value);
  });
}
