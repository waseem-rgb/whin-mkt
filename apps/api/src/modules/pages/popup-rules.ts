// M08-03: a pop-up's definition — its content (one variant, or two for an A/B test), when it shows
// (trigger: on load, after some seconds, after scrolling, on exit intent; page address rules), how
// often (frequency caps), its dates — checked here. The site script (/t/<site key>.js) runs the same
// rules in the visitor's browser; `urlMatches` and `capAllows` are the reference it follows.
//
import type { FieldProblem } from '../../errors/api-error.js';
import { type PageDocument, parsePageDocument } from './page-blocks.js';

export const TRIGGERS = ['load', 'time', 'scroll', 'exit'] as const;
export type TriggerKind = (typeof TRIGGERS)[number];
export const URL_OPS = ['contains', 'equals', 'starts_with'] as const;
export type UrlOp = (typeof URL_OPS)[number];
export const FREQUENCIES = ['session', 'day', 'days', 'always'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export type UrlRule = { op: UrlOp; value: string; exclude: boolean };
export type PopupDefinition = {
  variants: { a: PageDocument; b: PageDocument | null };
  /** A/B: two variants, `split` per cent of visitors see A (the rest B), until a person picks a winner. */
  ab: { enabled: boolean; split: number };
  trigger: { kind: TriggerKind; seconds: number; percent: number };
  /** Empty: every page. Otherwise the page must match one "show" rule and no "exclude" rule. */
  pages: UrlRule[];
  caps: { frequency: Frequency; everyDays: number; maxPerVisitor: number | null; stopAfterConversion: boolean };
  schedule: { startsAt: string | null; endsAt: string | null };
  position: 'center' | 'bottom';
};

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const int = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

function readDate(problems: FieldProblem[], field: string, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value)) || !/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    problems.push({ field, code: 'field_invalid' });
    return null;
  }
  return new Date(value).toISOString();
}

/** Checks a pop-up definition; problems name the field ("variants.a.blocks.0.label", "caps.everyDays"). */
export function parsePopupDefinition(input: unknown): { definition: PopupDefinition; problems: FieldProblem[] } {
  const raw = object(input) ?? {};
  const problems: FieldProblem[] = [];
  const variantsIn = object(raw.variants) ?? {};
  const abIn = object(raw.ab) ?? {};
  const abEnabled = abIn.enabled === true;
  const prefix = (variant: 'a' | 'b', list: FieldProblem[]) => list.map((problem) => ({ ...problem, field: `variants.${variant}.${problem.field}` }));
  const a = parsePageDocument(variantsIn.a ?? { blocks: [] }, { popup: true });
  problems.push(...prefix('a', a.problems));
  let b: PageDocument | null = null;
  if (abEnabled) {
    const parsed = parsePageDocument(variantsIn.b ?? { blocks: [] }, { popup: true });
    problems.push(...prefix('b', parsed.problems));
    b = parsed.document;
  }
  const split = int(abIn.split, 10, 90) ? (abIn.split as number) : 50;
  if (abIn.split !== undefined && !int(abIn.split, 10, 90)) problems.push({ field: 'ab.split', code: 'popup_split_invalid' });

  const triggerIn = object(raw.trigger) ?? {};
  const kind: TriggerKind = (TRIGGERS as readonly unknown[]).includes(triggerIn.kind) ? (triggerIn.kind as TriggerKind) : 'time';
  if (triggerIn.kind !== undefined && !(TRIGGERS as readonly unknown[]).includes(triggerIn.kind)) problems.push({ field: 'trigger.kind', code: 'invalid_choice' });
  const seconds = int(triggerIn.seconds, 0, 600) ? (triggerIn.seconds as number) : 10;
  if (kind === 'time' && triggerIn.seconds !== undefined && !int(triggerIn.seconds, 0, 600)) problems.push({ field: 'trigger.seconds', code: 'popup_number_range' });
  const percent = int(triggerIn.percent, 1, 100) ? (triggerIn.percent as number) : 50;
  if (kind === 'scroll' && triggerIn.percent !== undefined && !int(triggerIn.percent, 1, 100)) problems.push({ field: 'trigger.percent', code: 'popup_number_range' });

  const pagesIn = Array.isArray(raw.pages) ? raw.pages : [];
  if (pagesIn.length > 20) problems.push({ field: 'pages', code: 'page_too_many_items' });
  const pages: UrlRule[] = pagesIn.slice(0, 20).map((rule, i) => {
    const item = object(rule) ?? {};
    const op: UrlOp = (URL_OPS as readonly unknown[]).includes(item.op) ? (item.op as UrlOp) : 'contains';
    const value = typeof item.value === 'string' ? item.value.trim().slice(0, 300) : '';
    if (!value) problems.push({ field: `pages.${i}.value`, code: 'field_required' });
    else if (/[\s<>"]/.test(value)) problems.push({ field: `pages.${i}.value`, code: 'field_invalid' });
    return { op, value, exclude: item.exclude === true };
  });

  const capsIn = object(raw.caps) ?? {};
  const frequency: Frequency = (FREQUENCIES as readonly unknown[]).includes(capsIn.frequency) ? (capsIn.frequency as Frequency) : 'session';
  const everyDays = int(capsIn.everyDays, 1, 365) ? (capsIn.everyDays as number) : 7;
  if (frequency === 'days' && capsIn.everyDays !== undefined && !int(capsIn.everyDays, 1, 365)) problems.push({ field: 'caps.everyDays', code: 'popup_number_range' });
  let maxPerVisitor: number | null = null;
  if (capsIn.maxPerVisitor !== undefined && capsIn.maxPerVisitor !== null && capsIn.maxPerVisitor !== '') {
    if (int(capsIn.maxPerVisitor, 1, 100)) maxPerVisitor = capsIn.maxPerVisitor as number;
    else problems.push({ field: 'caps.maxPerVisitor', code: 'popup_number_range' });
  }

  const scheduleIn = object(raw.schedule) ?? {};
  const startsAt = readDate(problems, 'schedule.startsAt', scheduleIn.startsAt);
  const endsAt = readDate(problems, 'schedule.endsAt', scheduleIn.endsAt);
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) problems.push({ field: 'schedule.endsAt', code: 'popup_dates_order' });

  return {
    definition: {
      variants: { a: a.document, b },
      ab: { enabled: abEnabled, split },
      trigger: { kind, seconds, percent },
      pages,
      caps: { frequency, everyDays, maxPerVisitor, stopAfterConversion: capsIn.stopAfterConversion !== false },
      schedule: { startsAt, endsAt },
      position: raw.position === 'bottom' ? 'bottom' : 'center',
    },
    problems,
  };
}

/** Whether a page address (its path and query) passes the pop-up's page rules. */
export function urlMatches(rules: UrlRule[], path: string): boolean {
  const test = (rule: UrlRule) => {
    const target = rule.op === 'equals' ? path.split('?')[0]!.replace(/\/+$/, '') || '/' : path;
    const value = rule.op === 'equals' ? rule.value.replace(/\/+$/, '') || '/' : rule.value;
    if (rule.op === 'equals') return target.toLowerCase() === value.toLowerCase();
    if (rule.op === 'starts_with') return target.toLowerCase().startsWith(value.toLowerCase());
    return target.toLowerCase().includes(value.toLowerCase());
  };
  if (rules.filter((rule) => rule.exclude).some(test)) return false;
  const shows = rules.filter((rule) => !rule.exclude);
  return shows.length === 0 || shows.some(test);
}

/** What the browser remembers about one pop-up (no visitor id): when it was shown, whether it converted. */
export type SeenState = { shown: number[]; converted: boolean; sessionShown: boolean };

/** Whether the caps let the pop-up show again now. */
export function capAllows(caps: PopupDefinition['caps'], seen: SeenState, now: number): boolean {
  if (caps.stopAfterConversion && seen.converted) return false;
  if (caps.maxPerVisitor !== null && seen.shown.length >= caps.maxPerVisitor) return false;
  const last = seen.shown.length ? Math.max(...seen.shown) : null;
  if (caps.frequency === 'session') return !seen.sessionShown;
  if (caps.frequency === 'day') return last === null || now - last >= 86_400_000;
  if (caps.frequency === 'days') return last === null || now - last >= caps.everyDays * 86_400_000;
  return true;
}

/** Whether the pop-up runs at a moment (on, and inside its dates). */
export function scheduled(definition: Pick<PopupDefinition, 'schedule'>, now: Date): boolean {
  const { startsAt, endsAt } = definition.schedule;
  if (startsAt && Date.parse(startsAt) > now.getTime()) return false;
  if (endsAt && Date.parse(endsAt) <= now.getTime()) return false;
  return true;
}
