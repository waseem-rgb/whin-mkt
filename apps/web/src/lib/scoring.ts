// M08-04: lead scoring models and contact scores as the API sends them.

export const FIT_FIELDS = ['country', 'city', 'language', 'company_name', 'source', 'email_domain', 'tags'] as const;
export const FIT_OPERATORS = ['equals', 'not_equals', 'in', 'contains', 'is_set'] as const;
export const BEHAVIOUR_EVENTS = ['form_submitted', 'email_opened', 'email_clicked', 'whatsapp_reply', 'sms_reply', 'link_clicked', 'page_visit', 'purchase', 'event_attended', 'event_no_show'] as const;

export type Decay = { kind: 'none' } | { kind: 'half_life'; days: number } | { kind: 'step'; lose: number; everyDays: number };
export type FitRule = { id: string; kind: 'fit'; label: string; field: string; operator: (typeof FIT_OPERATORS)[number]; value: string | string[] | null; points: number };
export type BehaviourRule = { id: string; kind: 'behaviour'; label: string; event: (typeof BEHAVIOUR_EVENTS)[number]; points: number; cap: number; windowDays: number; decay: Decay };
export type ScoringRule = FitRule | BehaviourRule;

export type ScoringModel = {
  id: string;
  brand: { id: string; name: string } | null;
  name: string;
  mqlThreshold: number;
  rules: ScoringRule[];
  version: number;
  lastRunAt: string | null;
  updatedBy: string;
  updatedAt: string;
  counts: { scored: number; mql: number };
};

export type ContactScore = {
  model: { id: string; name: string; brand: { id: string; name: string } | null; mqlThreshold: number };
  score: number;
  mql: boolean;
  mqlAt: string | null;
  computedAt: string | null;
  parts: { ruleId: string; label: string; points: number }[];
};

export type ScoreHistoryItem = {
  id: string;
  model: { id: string; name: string };
  before: number;
  after: number;
  changes: { ruleId: string; label: string; before: number; after: number }[];
  trigger: 'activity' | 'recompute' | 'rules_changed' | 'decay';
  becameMql: boolean;
  occurredAt: string;
};

/** A new rule id from its label (lower case, digits, - and _), not already used. */
export function ruleIdFrom(label: string, taken: string[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'rule';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** "+10" / "−5" / "0" with a real minus sign. */
export function signed(points: number): string {
  return points > 0 ? `+${points}` : points < 0 ? `−${Math.abs(points)}` : '0';
}
