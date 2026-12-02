// M04-05: where an A/B test's results come from. Nothing is sent before M06/M07 (email, WhatsApp,
// SMS, push), so the results are MOCK: a deterministic generator seeded by the test's id (the same
// test always gets the same figures), or figures typed in by hand. Both sit behind AbResultsSource,
// so the real channel results replace them later without touching the maths or the screens.
import type { FieldProblem } from '../../errors/api-error.js';
import { type AbChannel, LABELS, NO_OPEN_CHANNELS } from './ab-rules.js';

export type VariantResult = { label: string; sent: number; opens: number | null; clicks: number; orders: number };
export type ResultsKind = 'mock' | 'hand';

export type ResultsRequest = { testId: string; channel: AbChannel; perVariant: readonly number[]; labels: readonly string[] };

/** A source of per-variant results. M06/M07 add the real channels' source. */
export interface AbResultsSource {
  readonly kind: ResultsKind;
  results(request: ResultsRequest): VariantResult[];
}

/** A small, fast, seeded generator (mulberry32) over a string hash: the same seed, the same numbers. */
export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Typical rates the mock starts from (opened, clicked, ordered out of those sent). */
const BASE = { open: 0.24, click: 0.045, order: 0.009 };

export class MockResultsSource implements AbResultsSource {
  readonly kind = 'mock' as const;

  results(request: ResultsRequest): VariantResult[] {
    const random = seeded(request.testId);
    return request.labels.map((label, index) => {
      const sent = request.perVariant[index] ?? 0;
      // Each variant does 20 % worse to 35 % better than typical, always the same for this test.
      const lift = 0.8 + random() * 0.55;
      const opens = NO_OPEN_CHANNELS.includes(request.channel) ? null : Math.floor(sent * BASE.open * lift);
      const clicks = Math.floor(sent * BASE.click * lift);
      const orders = Math.floor(sent * BASE.order * lift);
      return { label, sent, opens, clicks, orders };
    });
  }
}

/** Figures typed in by hand: whole numbers, never more than were sent; no "opened" on WhatsApp or SMS. */
export function readHandResults(body: unknown, channel: AbChannel, labels: readonly string[], problems: FieldProblem[]): VariantResult[] {
  if (!Array.isArray(body) || body.length !== labels.length) {
    problems.push({ field: 'variants', code: 'ab_variant_count' });
    return [];
  }
  const whole = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_000_000_000;
  return body.map((raw, index) => {
    const at = (key: string) => `variants.${index}.${key}`;
    const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const sent = whole(v.sent) ? (v.sent as number) : (problems.push({ field: at('sent'), code: 'field_invalid' }), 0);
    const count = (key: 'clicks' | 'orders') => {
      if (!whole(v[key]) || (v[key] as number) > sent) {
        problems.push({ field: at(key), code: 'ab_result_over_sent' });
        return 0;
      }
      return v[key] as number;
    };
    let opens: number | null = null;
    if (NO_OPEN_CHANNELS.includes(channel)) {
      if (v.opens !== undefined && v.opens !== null) problems.push({ field: at('opens'), code: 'ab_metric_open_channel' });
    } else if (!whole(v.opens) || (v.opens as number) > sent) problems.push({ field: at('opens'), code: 'ab_result_over_sent' });
    else opens = v.opens as number;
    return { label: labels[index] ?? LABELS[index]!, sent, opens, clicks: count('clicks'), orders: count('orders') };
  });
}

/** The successes a metric counts. */
export function successesOf(result: VariantResult, metric: 'open' | 'click' | 'order'): number {
  return metric === 'open' ? (result.opens ?? 0) : metric === 'click' ? result.clicks : result.orders;
}
