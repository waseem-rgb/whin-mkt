// M04-05: an A/B test of a campaign — reading one from a request body and its rules (one variable
// per test, 2–4 variants A–D, the split, the winner metric per channel). Pure (no database), so
// every rule is tested on its own. Percentages are exact: whole tenths, never floats.
import type { FieldProblem } from '../../errors/api-error.js';
import { isUuid } from '../contacts/contact-input.js';
import { isLocalDateTime } from './activity-rules.js';
import { isPlainName } from './name-rules.js';
import { type Method, METHODS } from '../experiments/stats-rules.js';
import { isFullGrid } from '../experiments/test-rules.js';

export const AB_VARIABLES = ['subject', 'content', 'send_time', 'offer', /* M27-02 */ 'multivariate'] as const;
export type AbVariable = (typeof AB_VARIABLES)[number];
export const AB_CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type AbChannel = (typeof AB_CHANNELS)[number];
export const AB_METRICS = ['open', 'click', 'order'] as const;
export type AbMetric = (typeof AB_METRICS)[number];
/** What happens when the wait ends without a clear winner. Default: ask a person (WD-32). */
export const AB_FALLBACKS = ['ask_person', 'pick_best', 'keep_a'] as const;
export type AbFallback = (typeof AB_FALLBACKS)[number];
/** M27-01: real (every message really goes, results measured) or practice (nothing sent, simulated results). */
export const AB_DELIVERIES = ['real', 'practice'] as const;
export type AbDelivery = (typeof AB_DELIVERIES)[number];
/** M27-01: channels a real test can send on (push has no per-person A/B path yet: WD-381). */
export const REAL_CHANNELS: readonly AbChannel[] = ['email', 'whatsapp', 'sms'];
export const AB_STATUSES = ['draft', 'scheduled', 'running', 'needs_decision', 'completed', 'cancelled'] as const;
export type AbStatus = (typeof AB_STATUSES)[number];
/** Changes to the test itself are allowed only before it starts. */
export const AB_EDITABLE: readonly AbStatus[] = ['draft', 'scheduled'];
/** A–D for a test of one variable; a multivariate test has up to 9 cells (A–I). */
export const LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const;
export const MAX_VARIANTS = 4;
export const MAX_CELLS = 9;

/** Channels with no "opened" signal: an open-rate metric is refused there. */
export const NO_OPEN_CHANNELS: readonly AbChannel[] = ['whatsapp', 'sms'];
/** Channels with a subject line (email) or a title (push). */
export const SUBJECT_CHANNELS: readonly AbChannel[] = ['email', 'push'];

export const MAX_WAIT_HOURS = 168;
export const LIMITS = { name: 120, subject: 150, content: 2000, offer: 200 } as const;

export type VariantInput = { share: string; subject: string; content: string; offer: string; sendAt: string | null };
export type Variant = VariantInput & { label: (typeof LABELS)[number] };

export type AbInput = {
  name?: string;
  variable?: AbVariable;
  channel?: AbChannel;
  activityId?: string | null;
  metric?: AbMetric;
  testPercent?: string;
  waitHours?: number;
  fallback?: AbFallback;
  startsAt?: string | null;
  variants?: VariantInput[];
  delivery?: AbDelivery;
  /** M27-03: fixed, sequential or Bayesian statistics, and a fixed test's planned people per variant. */
  method?: Method;
  plannedPerVariant?: number | null;
  /** M27-04: bandit mode (real email, SMS or WhatsApp tests). */
  bandit?: boolean;
};

export const AB_FIELDS = ['name', 'variable', 'channel', 'activityId', 'metric', 'testPercent', 'waitHours', 'fallback', 'startsAt', 'variants', 'delivery', 'method', 'plannedPerVariant', 'bandit'] as const;
const VARIANT_FIELDS = ['share', 'subject', 'content', 'offer', 'sendAt'];

const PERCENT = /^\d{1,3}(\.\d)?$/;

/** A percentage with at most one decimal, as whole tenths ("12.5" → 125); null when it is not one. */
export function tenthsOf(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!PERCENT.test(text)) return null;
  const [whole, fraction = '0'] = text.split('.');
  return Number(whole) * 10 + Number(fraction);
}

/** Whole tenths back to text: 500 → "50", 125 → "12.5". */
export function percentText(tenths: number): string {
  return tenths % 10 ? `${Math.floor(tenths / 10)}.${tenths % 10}` : String(tenths / 10);
}

/** The variants' shares must add up to exactly 100 % (in tenths, so 33.3 + 33.3 + 33.4 is fine and 33.3 × 3 is not). */
export function splitTotalsHundred(shares: readonly string[]): boolean {
  const tenths = shares.map(tenthsOf);
  return tenths.every((t) => t !== null && t > 0) && tenths.reduce<number>((sum, t) => sum + t!, 0) === 1000;
}

/** A field problem for the metric on this channel (WhatsApp and SMS have no "opened"). */
export function metricProblem(metric: AbMetric, channel: AbChannel): FieldProblem | null {
  return metric === 'open' && NO_OPEN_CHANNELS.includes(channel) ? { field: 'metric', code: 'ab_metric_open_channel' } : null;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : null);

/** Reads the fields present in the body; each wrong one is a field problem. */
export function readAbInput(body: Record<string, unknown>, problems: FieldProblem[]): AbInput {
  const out: AbInput = {};
  const has = (key: string) => Object.hasOwn(body, key);
  if (has('name')) {
    const name = text(body.name) ?? '';
    if (!name || name.length > LIMITS.name || !isPlainName(name)) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
    else out.name = name;
  }
  const choice = <T extends string>(key: keyof AbInput, list: readonly T[]) => {
    if (!has(key)) return;
    if ((list as readonly unknown[]).includes(body[key])) (out as Record<string, unknown>)[key] = body[key];
    else problems.push({ field: key, code: 'invalid_choice' });
  };
  choice('variable', AB_VARIABLES);
  choice('channel', AB_CHANNELS);
  choice('metric', AB_METRICS);
  choice('fallback', AB_FALLBACKS);
  choice('delivery', AB_DELIVERIES);
  choice('method', METHODS);
  if (has('bandit')) {
    if (typeof body.bandit === 'boolean') out.bandit = body.bandit;
    else problems.push({ field: 'bandit', code: 'field_invalid' });
  }
  if (has('plannedPerVariant')) {
    const planned = body.plannedPerVariant;
    if (planned === null || planned === '') out.plannedPerVariant = null;
    else if (typeof planned === 'number' && Number.isInteger(planned) && planned >= 1 && planned <= 10_000_000) out.plannedPerVariant = planned;
    else problems.push({ field: 'plannedPerVariant', code: 'field_invalid' });
  }
  if (has('activityId')) {
    if (body.activityId === null || body.activityId === '') out.activityId = null;
    else if (isUuid(body.activityId)) out.activityId = body.activityId;
    else problems.push({ field: 'activityId', code: 'field_invalid' });
  }
  if (has('testPercent')) {
    const tenths = tenthsOf(body.testPercent);
    // The test group is 1 % to 90 % of the audience: someone must be left for the winner.
    if (tenths === null || tenths < 10 || tenths > 900) problems.push({ field: 'testPercent', code: 'ab_test_percent' });
    else out.testPercent = percentText(tenths);
  }
  if (has('waitHours')) {
    const hours = body.waitHours;
    if (typeof hours === 'number' && Number.isInteger(hours) && hours >= 1 && hours <= MAX_WAIT_HOURS) out.waitHours = hours;
    else problems.push({ field: 'waitHours', code: 'ab_wait_hours' });
  }
  if (has('startsAt')) {
    if (body.startsAt === null || body.startsAt === '') out.startsAt = null;
    else if (isLocalDateTime(body.startsAt)) out.startsAt = body.startsAt;
    else problems.push({ field: 'startsAt', code: 'field_invalid' });
  }
  if (has('variants')) {
    const list = body.variants;
    if (!Array.isArray(list) || list.length < 2 || list.length > MAX_CELLS) problems.push({ field: 'variants', code: 'ab_variant_count' });
    else {
      const variants: VariantInput[] = [];
      list.forEach((raw, index) => {
        const at = (key: string) => `variants.${index}.${key}`;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((key) => !VARIANT_FIELDS.includes(key))) {
          problems.push({ field: `variants.${index}`, code: 'field_invalid' });
          return;
        }
        const v = raw as Record<string, unknown>;
        const tenths = tenthsOf(v.share);
        if (tenths === null || tenths <= 0 || tenths > 1000) problems.push({ field: at('share'), code: 'ab_share_invalid' });
        const subject = v.subject === undefined || v.subject === null ? '' : text(v.subject);
        const content = text(v.content);
        const offer = v.offer === undefined || v.offer === null ? '' : text(v.offer);
        if (subject === null || subject.length > LIMITS.subject) problems.push({ field: at('subject'), code: 'field_invalid' });
        if (content === null || content.length > LIMITS.content) problems.push({ field: at('content'), code: content === null ? 'field_required' : 'field_too_long' });
        else if (!content) problems.push({ field: at('content'), code: 'field_required' });
        if (offer === null || offer.length > LIMITS.offer) problems.push({ field: at('offer'), code: 'field_invalid' });
        let sendAt: string | null = null;
        if (v.sendAt !== undefined && v.sendAt !== null && v.sendAt !== '') {
          if (isLocalDateTime(v.sendAt)) sendAt = v.sendAt;
          else problems.push({ field: at('sendAt'), code: 'field_invalid' });
        }
        variants.push({ share: tenths === null ? '' : percentText(tenths), subject: subject ?? '', content: content ?? '', offer: offer ?? '', sendAt });
      });
      if (variants.length === list.length) out.variants = variants;
    }
  }
  return out;
}

export type AbDefinition = Required<Omit<AbInput, 'activityId' | 'startsAt' | 'plannedPerVariant'>> & { activityId: string | null; startsAt: string | null; plannedPerVariant: number | null };

/**
 * The rules over a whole test (after the fields are read): one variable only — the tested field
 * differs between every two variants and every other field is the same; the split totals 100 %;
 * the metric and the variable suit the channel; a send time per variant only for a send-time test.
 */
export function definitionProblems(d: AbDefinition): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const metric = metricProblem(d.metric, d.channel);
  if (metric) problems.push(metric);
  if (d.variable === 'subject' && !SUBJECT_CHANNELS.includes(d.channel)) problems.push({ field: 'variable', code: 'ab_subject_channel' });
  if (d.delivery === 'real' && !REAL_CHANNELS.includes(d.channel)) problems.push({ field: 'delivery', code: 'ab_real_channel' });
  // M27-04: a bandit really sends (its waves follow measured results) and goes in waves, not at set times.
  if (d.bandit && (d.delivery !== 'real' || d.variable === 'send_time')) problems.push({ field: 'bandit', code: 'ab_bandit_real' });
  if (!splitTotalsHundred(d.variants.map((v) => v.share))) problems.push({ field: 'variants', code: 'ab_split_total' });
  d.variants.forEach((v, index) => {
    if (SUBJECT_CHANNELS.includes(d.channel) && !v.subject) problems.push({ field: `variants.${index}.subject`, code: 'field_required' });
    if (d.variable === 'offer' && !v.offer) problems.push({ field: `variants.${index}.offer`, code: 'field_required' });
    if (d.variable === 'send_time' && !v.sendAt) problems.push({ field: `variants.${index}.sendAt`, code: 'field_required' });
  });
  if (d.variable !== 'send_time' && !d.startsAt) problems.push({ field: 'startsAt', code: 'field_required' });
  if (d.variable !== 'multivariate' && d.variants.length > MAX_VARIANTS) problems.push({ field: 'variants', code: 'ab_variant_count' });
  if (problems.length) return problems;
  if (d.variable === 'multivariate') {
    // M27-02: email only; 2–3 subjects × 2–3 contents, every combination once; nothing else differs.
    if (d.channel !== 'email') problems.push({ field: 'variable', code: 'ab_multivariate_channel' });
    else if (!isFullGrid(d.variants.map((v, index) => ({ label: LABELS[index]!, subject: v.subject, content: v.content })))) problems.push({ field: 'variants', code: 'ab_multivariate_grid' });
    else if (new Set(d.variants.map((v) => v.offer)).size > 1) problems.push({ field: 'variants', code: 'ab_one_variable' });
    return problems;
  }
  const tested: Record<Exclude<AbVariable, 'multivariate'>, keyof VariantInput> = { subject: 'subject', content: 'content', send_time: 'sendAt', offer: 'offer' };
  const key = tested[d.variable];
  const values = d.variants.map((v) => (key === 'sendAt' ? v.sendAt : (v[key] as string).toLowerCase()));
  if (new Set(values).size !== values.length) problems.push({ field: 'variants', code: 'ab_variants_same' });
  for (const other of ['subject', 'content', 'offer', 'sendAt'] as const) {
    if (other === key) continue;
    // A send-time test's variants carry their own send times; the others have none.
    if (other === 'sendAt' && d.variable !== 'send_time') continue;
    if (new Set(d.variants.map((v) => v[other] ?? '')).size > 1) {
      problems.push({ field: 'variants', code: 'ab_one_variable' });
      break;
    }
  }
  return problems;
}

/** Labels A, B, C, D in order. Send times only on a send-time test. */
export function labelled(variants: readonly VariantInput[], variable: AbVariable): Variant[] {
  return variants.map((v, index) => ({ ...v, sendAt: variable === 'send_time' ? v.sendAt : null, label: LABELS[index]! }));
}

/** When the test group goes out: the start, or each variant's own time on a send-time test (wall-clock, company time zone). */
export function sendMoments(d: { variable: AbVariable; startsAt: string | null; variants: readonly Variant[] }): { label: string | null; at: string }[] {
  if (d.variable === 'send_time') return d.variants.map((v) => ({ label: v.label, at: v.sendAt! }));
  return d.startsAt ? [{ label: null, at: d.startsAt }] : [];
}

/** People in the test group and per variant (whole people, rounded down; the rest get the winner). */
export function groupSizes(audience: number, testPercent: string, shares: readonly string[]): { test: number; perVariant: number[]; rest: number } {
  const tenths = tenthsOf(testPercent) ?? 0;
  const perVariant = shares.map((share) => Math.floor((audience * tenths * (tenthsOf(share) ?? 0)) / 1_000_000));
  const test = perVariant.reduce((sum, n) => sum + n, 0);
  return { test, perVariant, rest: Math.max(audience - test, 0) };
}
