// M08-04: lead scoring rules and the score itself. Pure functions with the clock passed in, so a
// score is the same whenever and wherever it is worked out (WD-65).
//
// - Fit rules look at the contact's fields (country = AE → +10; job title contains "manager" → +5).
// - Behaviour rules look at activity (form sent, email opened or clicked, WhatsApp / SMS reply,
//   page visit, purchase, link clicked) within a window: each event is worth the rule's points,
//   less with age (decay: none, a half-life, or "lose X points every N days"); a rule never gives
//   more than its cap.
// - The score is the sum of every rule's points, never below 0. Each rule's points are kept, so a
//   change can say which rules moved it.
import type { FieldProblem } from '../../errors/api-error.js';

export const FIT_FIELDS = ['country', 'city', 'language', 'company_name', 'source', 'email_domain', 'tags'] as const;
export type FitField = (typeof FIT_FIELDS)[number] | `custom:${string}`;
export const FIT_OPERATORS = ['equals', 'not_equals', 'in', 'contains', 'is_set'] as const;
export type FitOperator = (typeof FIT_OPERATORS)[number];
export const BEHAVIOUR_EVENTS = ['form_submitted', 'email_opened', 'email_clicked', 'whatsapp_reply', 'sms_reply', 'link_clicked', 'page_visit', 'purchase', /* M14-04 */ 'event_attended', 'event_no_show'] as const;
export type BehaviourEvent = (typeof BEHAVIOUR_EVENTS)[number];
export const MAX_RULES = 50;
export const MAX_POINTS = 100;
export const MAX_CAP = 1000;
const RULE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const CUSTOM = /^custom:[a-z][a-z0-9_]{0,39}$/;
const DAY_MS = 86_400_000;

export type Decay = { kind: 'none' } | { kind: 'half_life'; days: number } | { kind: 'step'; lose: number; everyDays: number };
export type FitRule = { id: string; kind: 'fit'; label: string; field: FitField; operator: FitOperator; value: string | string[] | null; points: number };
export type BehaviourRule = { id: string; kind: 'behaviour'; label: string; event: BehaviourEvent; points: number; cap: number; windowDays: number; decay: Decay };
export type ScoringRule = FitRule | BehaviourRule;

export type ContactFacts = {
  country: string | null;
  city: string | null;
  language: string | null;
  companyName: string | null;
  source: string | null;
  email: string | null;
  tags: string[];
  custom: Record<string, string>;
};
export type ActivityEvent = { type: BehaviourEvent; at: Date };
export type ScoreResult = { score: number; parts: Record<string, number> };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const int = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Clean rules, or the problems (field paths `rules.<n>.<part>`). */
export function readRules(raw: unknown): { rules: ScoringRule[]; problems: FieldProblem[] } {
  const problems: FieldProblem[] = [];
  if (!Array.isArray(raw)) return { rules: [], problems: [{ field: 'rules', code: 'field_invalid' }] };
  if (raw.length > MAX_RULES) problems.push({ field: 'rules', code: 'scoring_too_many_rules' });
  const ids = new Set<string>();
  const rules: ScoringRule[] = [];
  raw.slice(0, MAX_RULES).forEach((item, index) => {
    const at = `rules.${index}`;
    if (!isObject(item)) {
      problems.push({ field: at, code: 'field_invalid' });
      return;
    }
    const id = typeof item.id === 'string' ? item.id : '';
    if (!RULE_ID.test(id)) problems.push({ field: `${at}.id`, code: 'field_invalid' });
    else if (ids.has(id)) problems.push({ field: `${at}.id`, code: 'field_invalid' });
    ids.add(id);
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (label.length > 120) problems.push({ field: `${at}.label`, code: 'field_too_long' });
    if (!int(item.points, -MAX_POINTS, MAX_POINTS) || item.points === 0) problems.push({ field: `${at}.points`, code: 'scoring_points_invalid' });
    const points = int(item.points, -MAX_POINTS, MAX_POINTS) ? (item.points as number) : 0;
    if (item.kind === 'fit') {
      const field = typeof item.field === 'string' && ((FIT_FIELDS as readonly string[]).includes(item.field) || CUSTOM.test(item.field)) ? (item.field as FitField) : null;
      if (!field) problems.push({ field: `${at}.field`, code: 'invalid_choice' });
      const operator = (FIT_OPERATORS as readonly unknown[]).includes(item.operator) ? (item.operator as FitOperator) : null;
      if (!operator) problems.push({ field: `${at}.operator`, code: 'invalid_choice' });
      let value: string | string[] | null = null;
      if (operator === 'in') {
        const list = Array.isArray(item.value) ? item.value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim().slice(0, 100)) : [];
        if (!list.length || list.length > 50) problems.push({ field: `${at}.value`, code: 'field_required' });
        value = list;
      } else if (operator && operator !== 'is_set') {
        const text = typeof item.value === 'string' ? item.value.trim() : '';
        if (!text) problems.push({ field: `${at}.value`, code: 'field_required' });
        else if (text.length > 100) problems.push({ field: `${at}.value`, code: 'field_too_long' });
        value = text.slice(0, 100);
      }
      rules.push({ id, kind: 'fit', label, field: field ?? 'country', operator: operator ?? 'equals', value, points });
      return;
    }
    if (item.kind === 'behaviour') {
      const event = (BEHAVIOUR_EVENTS as readonly unknown[]).includes(item.event) ? (item.event as BehaviourEvent) : null;
      if (!event) problems.push({ field: `${at}.event`, code: 'invalid_choice' });
      const cap = item.cap === undefined ? MAX_POINTS : item.cap;
      if (!int(cap, 1, MAX_CAP)) problems.push({ field: `${at}.cap`, code: 'field_invalid' });
      const windowDays = item.windowDays === undefined ? 180 : item.windowDays;
      if (!int(windowDays, 1, 730)) problems.push({ field: `${at}.windowDays`, code: 'field_invalid' });
      const decay = readDecay(item.decay, `${at}.decay`, problems);
      rules.push({ id, kind: 'behaviour', label, event: event ?? 'form_submitted', points, cap: int(cap, 1, MAX_CAP) ? (cap as number) : MAX_POINTS, windowDays: int(windowDays, 1, 730) ? (windowDays as number) : 180, decay });
      return;
    }
    problems.push({ field: `${at}.kind`, code: 'invalid_choice' });
  });
  return { rules, problems };
}

function readDecay(raw: unknown, at: string, problems: FieldProblem[]): Decay {
  if (raw === undefined || raw === null) return { kind: 'none' };
  if (!isObject(raw)) {
    problems.push({ field: at, code: 'field_invalid' });
    return { kind: 'none' };
  }
  if (raw.kind === 'none') return { kind: 'none' };
  if (raw.kind === 'half_life') {
    if (!int(raw.days, 1, 365)) problems.push({ field: `${at}.days`, code: 'field_invalid' });
    return { kind: 'half_life', days: int(raw.days, 1, 365) ? (raw.days as number) : 30 };
  }
  if (raw.kind === 'step') {
    if (!int(raw.lose, 1, MAX_POINTS)) problems.push({ field: `${at}.lose`, code: 'field_invalid' });
    if (!int(raw.everyDays, 1, 365)) problems.push({ field: `${at}.everyDays`, code: 'field_invalid' });
    return { kind: 'step', lose: int(raw.lose, 1, MAX_POINTS) ? (raw.lose as number) : 1, everyDays: int(raw.everyDays, 1, 365) ? (raw.everyDays as number) : 30 };
  }
  problems.push({ field: `${at}.kind`, code: 'invalid_choice' });
  return { kind: 'none' };
}

/** What one event is worth after `ageDays` (the sign of the points is kept; never past 0). */
export function decayed(points: number, ageDays: number, decay: Decay): number {
  if (ageDays <= 0 || decay.kind === 'none') return points;
  if (decay.kind === 'half_life') return points * 0.5 ** (ageDays / decay.days);
  const lost = Math.floor(ageDays / decay.everyDays) * decay.lose;
  return points > 0 ? Math.max(0, points - lost) : Math.min(0, points + lost);
}

function fitValue(facts: ContactFacts, field: FitField): string[] {
  const text = (value: string | null) => (value ? [value] : []);
  switch (field) {
    case 'country':
      return text(facts.country);
    case 'city':
      return text(facts.city);
    case 'language':
      return text(facts.language);
    case 'company_name':
      return text(facts.companyName);
    case 'source':
      return text(facts.source);
    case 'email_domain':
      return text(facts.email?.split('@')[1] ?? null);
    case 'tags':
      return facts.tags;
    default:
      return text(facts.custom[field.slice('custom:'.length)] ?? null);
  }
}

export function fitMatches(rule: FitRule, facts: ContactFacts): boolean {
  const values = fitValue(facts, rule.field).map((value) => value.trim().toLowerCase());
  const wanted = (Array.isArray(rule.value) ? rule.value : rule.value ? [rule.value] : []).map((value) => value.toLowerCase());
  switch (rule.operator) {
    case 'is_set':
      return values.some((value) => value !== '');
    case 'equals':
      return values.some((value) => value === wanted[0]);
    case 'not_equals':
      return !values.some((value) => value === wanted[0]);
    case 'in':
      return values.some((value) => wanted.includes(value));
    case 'contains':
      return values.some((value) => value.includes(wanted[0] ?? ''));
  }
}

/** The score of one contact at `now`. */
export function computeScore(rules: ScoringRule[], facts: ContactFacts, events: ActivityEvent[], now: Date): ScoreResult {
  const parts: Record<string, number> = {};
  let total = 0;
  for (const rule of rules) {
    let points = 0;
    if (rule.kind === 'fit') points = fitMatches(rule, facts) ? rule.points : 0;
    else {
      let sum = 0;
      for (const event of events) {
        if (event.type !== rule.event) continue;
        const age = (now.getTime() - event.at.getTime()) / DAY_MS;
        if (age < 0 || age > rule.windowDays) continue;
        sum += decayed(rule.points, age, rule.decay);
      }
      points = Math.max(-rule.cap, Math.min(rule.cap, Math.round(sum)));
    }
    if (points !== 0) parts[rule.id] = points;
    total += points;
  }
  return { score: Math.max(0, total), parts };
}

/** Which rules moved a score (for the history), with a label for each. */
export function changesBetween(rules: ScoringRule[], before: Record<string, number>, after: Record<string, number>): { ruleId: string; label: string; before: number; after: number }[] {
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return ids
    .filter((id) => (before[id] ?? 0) !== (after[id] ?? 0))
    .map((id) => ({ ruleId: id, label: ruleLabel(rules.find((rule) => rule.id === id)) || id, before: before[id] ?? 0, after: after[id] ?? 0 }));
}

/** A rule's own label, else a short description ("country in AE", "email_opened"). */
export function ruleLabel(rule: ScoringRule | undefined): string {
  if (!rule) return '';
  if (rule.label) return rule.label;
  if (rule.kind === 'behaviour') return rule.event;
  const value = Array.isArray(rule.value) ? rule.value.join(', ') : (rule.value ?? '');
  return `${rule.field} ${rule.operator}${value ? ` ${value}` : ''}`.slice(0, 120);
}

/** The starting model of a company (sample and new companies): fit and behaviour rules, MQL at 50. */
export function starterRules(country: string): ScoringRule[] {
  return [
    { id: 'fit-country', kind: 'fit', label: '', field: 'country', operator: 'equals', value: country, points: 10 },
    { id: 'fit-company', kind: 'fit', label: '', field: 'company_name', operator: 'is_set', value: null, points: 5 },
    { id: 'form', kind: 'behaviour', label: '', event: 'form_submitted', points: 20, cap: 40, windowDays: 180, decay: { kind: 'half_life', days: 30 } },
    { id: 'email-open', kind: 'behaviour', label: '', event: 'email_opened', points: 2, cap: 10, windowDays: 90, decay: { kind: 'step', lose: 1, everyDays: 30 } },
    { id: 'email-click', kind: 'behaviour', label: '', event: 'email_clicked', points: 5, cap: 20, windowDays: 90, decay: { kind: 'half_life', days: 30 } },
    { id: 'whatsapp-reply', kind: 'behaviour', label: '', event: 'whatsapp_reply', points: 10, cap: 30, windowDays: 90, decay: { kind: 'half_life', days: 30 } },
    // M14-04: coming to an event counts; not coming after registering counts a little against.
    { id: 'event-attended', kind: 'behaviour', label: '', event: 'event_attended', points: 15, cap: 30, windowDays: 180, decay: { kind: 'half_life', days: 60 } },
    { id: 'event-no-show', kind: 'behaviour', label: '', event: 'event_no_show', points: -5, cap: 10, windowDays: 90, decay: { kind: 'none' } },
  ];
}
