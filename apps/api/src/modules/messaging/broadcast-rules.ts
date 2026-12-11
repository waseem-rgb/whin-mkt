// M07-03, M07-05, M07-06: the pure rules of WhatsApp broadcasts and SMS campaigns, tested without a
// database:
// - money: price × parts, summed per currency in ten-thousandths (BigInt), never floats, never
//   mixing currencies;
// - the promotional window: a recipient whose send time is outside the country pack's window is
//   moved to the window's next opening (the Compliance guard's nextAllowedAt), never dropped;
// - SMS parts (GSM-7 / UCS-2, the M05 maths) and the UAE opt-out line added when it is missing;
// - which sender header carries which category; WhatsApp tier → daily limit.
import type { Language } from '../../errors/messages.js';
import type { GuardResult } from '../compliance/compliance-guard.service.js';
import { smsInfo } from '../content/template-rules.js';
import type { Category, LoadedPack } from '../country-packs/pack-types.js';
import { toUnits } from '../identity/decimal-amount.js';
import type { MessagingLimit } from './providers/types.js';

// ------------------------------------------------------------ money

const SCALE = 10_000n;

/** Ten-thousandths → "12.3400" (4 decimals, as numeric(12,4) prints). */
export function unitsToAmount(units: bigint): string {
  const whole = units / SCALE;
  const fraction = (units % SCALE).toString().padStart(4, '0');
  return `${whole}.${fraction}`;
}

/** price × count, exactly ("0.1800" × 3 → "0.5400"). */
export function times(price: string, count: number): string {
  return unitsToAmount(toUnits(price) * BigInt(count));
}

export type CostLine = { currency: string; amount: string; messages: number };

/** Sums amounts per currency (never converted, never mixed). */
export class CurrencyTotals {
  private readonly totals = new Map<string, { units: bigint; messages: number }>();

  add(currency: string, amount: string, messages = 1): void {
    const entry = this.totals.get(currency) ?? { units: 0n, messages: 0 };
    entry.units += toUnits(amount);
    entry.messages += messages;
    this.totals.set(currency, entry);
  }

  lines(): CostLine[] {
    return [...this.totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, entry]) => ({ currency, amount: unitsToAmount(entry.units), messages: entry.messages }));
  }
}

/**
 * The estimate against the campaign's money left (both in the company currency). Over: the
 * broadcast is refused (WD-51); a cost in another currency cannot be compared and is only shown.
 */
export function budgetCheck(estimate: CostLine[], currency: string, remaining: string | null): { status: 'no_budget' | 'within' | 'over'; estimate: string; remaining: string | null; otherCurrencies: string[] } {
  const own = estimate.find((line) => line.currency === currency)?.amount ?? '0.0000';
  const otherCurrencies = estimate.filter((line) => line.currency !== currency && toUnits(line.amount) > 0n).map((line) => line.currency);
  if (remaining === null) return { status: 'no_budget', estimate: own, remaining, otherCurrencies };
  return { status: toUnits(own) > toUnits(remaining) ? 'over' : 'within', estimate: own, remaining, otherCurrencies };
}

/** budget − used, never below zero ("1500.0000" − "1600" → "0.0000"). */
export function remainingOf(budget: string, used: string[]): string {
  const left = used.reduce((sum, amount) => sum - toUnits(amount), toUnits(budget));
  return unitsToAmount(left > 0n ? left : 0n);
}

// ------------------------------------------------------------ the promotional window

// M20-11: the Send Governor's quiet hours wait the same way (nextAllowedAt on the person's clock).
export const WINDOW_CODES = ['outside_promotional_window', 'outside_recipient_window', 'governor_quiet_hours'] as const;
const NO_NEXT_CODES = ['outside_promotional_window_no_next', 'outside_recipient_window_no_next'];

/**
 * What the guard's answer means for the send time: `next` is the window's next opening when the
 * only problem is the promotional window (the message waits for it); `blocked` when something else
 * stops it (consent, DND, sender…) or the window never opens within the pack's search days.
 */
export function windowMove(result: { reasons: ReadonlyArray<Pick<GuardResult['reasons'][number], 'code' | 'outcome' | 'params'>> }): { next: Date | null; blocked: boolean } {
  let next: Date | null = null;
  let blocked = false;
  for (const reason of result.reasons) {
    if ((WINDOW_CODES as readonly string[]).includes(reason.code) && typeof reason.params.nextAllowedAt === 'string') {
      const at = new Date(reason.params.nextAllowedAt);
      if (!next || at.getTime() > next.getTime()) next = at;
    } else if (reason.outcome === 'block' || NO_NEXT_CODES.includes(reason.code)) blocked = true;
  }
  return { next, blocked };
}

// ------------------------------------------------------------ SMS

/** The most parts one SMS is charged and stored as (CW-6: the same cap for broadcasts and single sends). */
export const MAX_SMS_PARTS = 10;

/** How many SMS parts a text takes (GSM-7 160/153, UCS-2 70/67), at most MAX_SMS_PARTS. */
export function smsParts(text: string): number {
  return Math.min(MAX_SMS_PARTS, Math.max(1, smsInfo(text).segments));
}

/**
 * M07-06: the pack's opt-out line, added at the end when an SMS of this category needs one (the
 * pack's opt-out-text rule) and the text does not say it yet. Null: nothing to add.
 */
export function optOutLine(pack: LoadedPack, category: Category, text: string, language: Language): string | null {
  const rule = pack.rules.find((entry) => entry.type === 'opt-out-text' && (!entry.when?.channels || entry.when.channels.includes('sms')) && (!entry.when?.categories || entry.when.categories.includes(category)));
  if (!rule) return null;
  const params = rule.params as { phrases: string[]; mechanism: string[] };
  const lower = text.toLowerCase();
  const said = params.phrases.some((phrase) => lower.includes(phrase.toLowerCase())) && (params.mechanism.length === 0 || params.mechanism.some((item) => lower.includes(item.toLowerCase())));
  if (said) return null;
  const append = ((pack.channels.sms?.optOut as { append?: Partial<Record<Language, string>> } | undefined)?.append ?? {}) as Partial<Record<Language, string>>;
  return append[language] ?? append.en ?? null;
}

export function withOptOut(text: string, line: string | null): string {
  return line ? `${text.trimEnd()}\n${line}` : text;
}

// ------------------------------------------------------------ WhatsApp

/** Meta's messaging tier: business-initiated conversations per 24 hours. */
export const TIER_LIMITS: Record<MessagingLimit, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1_000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
  TIER_UNLIMITED: 1_000_000,
};

/** Messages per second we send at, per channel (below Meta's 80/s and a typical SMS gateway's). */
export const PER_SECOND: Record<'whatsapp' | 'sms', number> = { whatsapp: 20, sms: 10 };
