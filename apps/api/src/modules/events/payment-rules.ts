// M14-02: tickets, promo codes and money as pure functions (no database), unit-tested in
// payment-rules.test.ts:
//  - money is a decimal string with its currency; sums are worked out in the currency's minor units
//    (BigInt), never in floating point; a non-zero digit beyond the currency's decimals is refused;
//  - a ticket type (free or paid, its own capacity inside the event's, a sales window) and whether
//    it can be bought now;
//  - a promo code (percent or fixed; which types; how many uses; from / until) and the price after it;
//  - the tax inside a price, from the country pack's rate (WD-196: prices include tax; the receipt
//    shows the part; it is never added on top);
//  - the signed links of the mock gateway's hosted checkout page and of a receipt.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FieldProblem } from '../../errors/api-error.js';
import { isLocalDateTime } from '../campaigns/activity-rules.js';
import { CONTACT_LANGUAGES, type ContactLanguage } from '../contacts/contact-input.js';
import { currencyDecimals } from '../integrations/money.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import { zonedInstant } from './event-rules.js';

export const TICKET_KINDS = ['free', 'paid'] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];
export const PROMO_KINDS = ['percent', 'fixed'] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];
export const PAYMENT_PROVIDERS = ['mock_gateway', 'finance'] as const;
export type PaymentProviderKind = (typeof PAYMENT_PROVIDERS)[number];
export const ORDER_STATUSES = ['pending', 'paid', 'failed', 'expired', 'refunded', 'partly_refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const MAX_TICKET_TYPES = 10;
export const MAX_PROMO_CODES = 50;
export const MAX_PRICE = '10000000';
/** WD-197: a seat is held this long while the person pays (the hosted checkout's own limit). */
export const CHECKOUT_HOLD_MINUTES = 15;
/** WD-197: a paid place that opened up for someone on the waitlist is held this long for them to pay. */
export const PROMOTED_HOLD_HOURS = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
type LocalText = Partial<Record<ContactLanguage, string>>;

// ------------------------------------------------------------------ money

/** "1499.5" INR → 149950n (paise). Null when it is not an amount or has more decimals than the currency. */
export function toMinor(amount: string, currency: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(amount.trim());
  if (!match) return null;
  const decimals = currencyDecimals(currency);
  const fraction = match[2] ?? '';
  if (/[1-9]/.test(fraction.slice(decimals))) return null;
  return BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0').slice(0, decimals) || '0');
}

/** 149950n INR → "1499.50". */
export function fromMinor(minor: bigint, currency: string): string {
  const decimals = currencyDecimals(currency);
  const negative = minor < 0n;
  const value = negative ? -minor : minor;
  const unit = 10n ** BigInt(decimals);
  const whole = (value / unit).toString();
  const fraction = decimals ? `.${(value % unit).toString().padStart(decimals, '0')}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

/** A stored numeric ("1499.500") in the currency's own decimals ("1499.50"). */
export function normalised(amount: string, currency: string): string {
  const [whole = '0', fraction = ''] = amount.split('.');
  const decimals = currencyDecimals(currency);
  return decimals ? `${BigInt(whole).toString()}.${fraction.padEnd(decimals, '0').slice(0, decimals)}` : BigInt(whole).toString();
}

/** The tax inside a price that includes it: total × rate / (100 + rate), rounded half up to the minor unit. */
export function taxInside(totalMinor: bigint, rate: string): bigint {
  const match = /^(\d{1,2})(?:\.(\d{1,3}))?$/.exec(rate);
  if (!match) return 0n;
  const milli = BigInt(match[1]!) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0'));
  if (milli === 0n) return 0n;
  const numerator = totalMinor * milli * 2n;
  const denominator = (100_000n + milli) * 2n;
  return (numerator + denominator / 2n) / denominator;
}

// ------------------------------------------------------------------ ticket types

export type TicketTypeInput = {
  name: LocalText;
  description: LocalText;
  kind: TicketKind;
  price: string;
  capacity: number | null;
  salesStartAt: Date | null;
  salesEndAt: Date | null;
  position: number;
  status: 'active' | 'hidden';
};

function localText(raw: unknown, field: string, max: number, problems: FieldProblem[]): LocalText {
  if (raw === undefined || raw === null) return {};
  if (!isObject(raw)) {
    problems.push({ field, code: 'field_invalid' });
    return {};
  }
  const out: LocalText = {};
  for (const [language, text] of Object.entries(raw)) {
    if (!(CONTACT_LANGUAGES as readonly string[]).includes(language) || (text !== null && text !== undefined && typeof text !== 'string')) {
      problems.push({ field: `${field}.${language}`, code: 'field_invalid' });
      continue;
    }
    const value = (text ?? '').trim();
    if (!value) continue;
    if (value.length > max) problems.push({ field: `${field}.${language}`, code: 'field_too_long' });
    else out[language as ContactLanguage] = value;
  }
  return out;
}

function localTime(body: Record<string, unknown>, key: string, timeZone: string, problems: FieldProblem[]): Date | null {
  const value = body[key];
  if (value === undefined || value === null || value === '') return null;
  if (!isLocalDateTime(value)) {
    problems.push({ field: key, code: 'field_invalid' });
    return null;
  }
  return zonedInstant(value, timeZone);
}

/** A ticket type as typed on the Tickets tab. Times are wall-clock in the event's zone. */
export function readTicketType(raw: unknown, ctx: { currency: string; timeZone: string; defaultLanguage: ContactLanguage }): { input: TicketTypeInput; problems: FieldProblem[] } {
  const body = isObject(raw) ? raw : {};
  const problems: FieldProblem[] = [];
  const name = localText(body.name, 'name', 80, problems);
  if (!name[ctx.defaultLanguage]) problems.push({ field: `name.${ctx.defaultLanguage}`, code: 'field_required' });
  const description = localText(body.description, 'description', 300, problems);
  const kind = (TICKET_KINDS as readonly unknown[]).includes(body.kind) ? (body.kind as TicketKind) : null;
  if (!kind) problems.push({ field: 'kind', code: 'invalid_choice' });
  let price = '0';
  if (kind === 'paid') {
    const minor = typeof body.price === 'string' ? toMinor(body.price, ctx.currency) : null;
    if (minor === null || minor <= 0n || minor > (toMinor(MAX_PRICE, ctx.currency) ?? 0n)) problems.push({ field: 'price', code: 'event_ticket_price_invalid' });
    else price = fromMinor(minor, ctx.currency);
  }
  let capacity: number | null = null;
  if (body.capacity !== undefined && body.capacity !== null && body.capacity !== '') {
    const value = typeof body.capacity === 'string' ? Number(body.capacity) : body.capacity;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100_000) problems.push({ field: 'capacity', code: 'event_capacity_invalid' });
    else capacity = value;
  }
  const salesStartAt = localTime(body, 'salesStartLocal', ctx.timeZone, problems);
  const salesEndAt = localTime(body, 'salesEndLocal', ctx.timeZone, problems);
  if (salesStartAt && salesEndAt && salesEndAt.getTime() <= salesStartAt.getTime()) problems.push({ field: 'salesEndLocal', code: 'event_window_invalid' });
  const position = typeof body.position === 'number' && Number.isInteger(body.position) && body.position >= 0 && body.position < 100 ? body.position : 0;
  const status = body.status === 'hidden' ? 'hidden' : 'active';
  return { input: { name, description, kind: kind ?? 'free', price, capacity, salesStartAt, salesEndAt, position, status }, problems };
}

export type TicketSaleState = 'on_sale' | 'not_yet' | 'ended' | 'sold_out' | 'hidden';

/** Whether a type can be chosen now (sold: its confirmed places and seats held for payment). */
export function ticketSaleState(type: { status: string; capacity: number | null; salesStartAt: Date | null; salesEndAt: Date | null }, sold: number, now: Date): TicketSaleState {
  if (type.status !== 'active') return 'hidden';
  if (type.salesStartAt && now.getTime() < type.salesStartAt.getTime()) return 'not_yet';
  if (type.salesEndAt && now.getTime() >= type.salesEndAt.getTime()) return 'ended';
  if (type.capacity !== null && sold >= type.capacity) return 'sold_out';
  return 'on_sale';
}

// ------------------------------------------------------------------ promo codes

export type PromoInput = {
  code: string;
  kind: PromoKind;
  value: string;
  ticketTypeIds: string[];
  maxUses: number | null;
  validFrom: Date | null;
  validUntil: Date | null;
  active: boolean;
};

/** Codes are kept in capitals; people may type them in any case. */
export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return /^[A-Z0-9_-]{3,30}$/.test(code) ? code : null;
}

export function readPromo(raw: unknown, ctx: { currency: string; timeZone: string; ticketTypeIds: string[] }): { input: PromoInput; problems: FieldProblem[] } {
  const body = isObject(raw) ? raw : {};
  const problems: FieldProblem[] = [];
  const code = cleanCode(body.code);
  if (!code) problems.push({ field: 'code', code: 'event_promo_code_invalid' });
  const kind = (PROMO_KINDS as readonly unknown[]).includes(body.kind) ? (body.kind as PromoKind) : null;
  if (!kind) problems.push({ field: 'kind', code: 'invalid_choice' });
  let value = '0';
  if (kind === 'percent') {
    const number = typeof body.value === 'string' ? Number(body.value) : body.value;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 100) problems.push({ field: 'value', code: 'event_promo_value_invalid' });
    else value = String(number);
  } else if (kind === 'fixed') {
    const minor = typeof body.value === 'string' ? toMinor(body.value, ctx.currency) : null;
    if (minor === null || minor <= 0n) problems.push({ field: 'value', code: 'event_promo_value_invalid' });
    else value = fromMinor(minor, ctx.currency);
  }
  const ids = Array.isArray(body.ticketTypeIds) ? [...new Set(body.ticketTypeIds)] : [];
  if (ids.some((id) => typeof id !== 'string' || !UUID.test(id) || !ctx.ticketTypeIds.includes(id.toLowerCase()))) problems.push({ field: 'ticketTypeIds', code: 'invalid_choice' });
  let maxUses: number | null = null;
  if (body.maxUses !== undefined && body.maxUses !== null && body.maxUses !== '') {
    const number = typeof body.maxUses === 'string' ? Number(body.maxUses) : body.maxUses;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 100_000) problems.push({ field: 'maxUses', code: 'field_invalid' });
    else maxUses = number;
  }
  const validFrom = localTime(body, 'validFromLocal', ctx.timeZone, problems);
  const validUntil = localTime(body, 'validUntilLocal', ctx.timeZone, problems);
  if (validFrom && validUntil && validUntil.getTime() <= validFrom.getTime()) problems.push({ field: 'validUntilLocal', code: 'event_window_invalid' });
  return {
    input: { code: code ?? '', kind: kind ?? 'percent', value, ticketTypeIds: (ids as string[]).map((id) => id.toLowerCase()), maxUses, validFrom, validUntil, active: body.active === undefined ? true : body.active === true },
    problems,
  };
}

export type PromoState = { kind: PromoKind; value: string; ticketTypeIds: string[]; maxUses: number | null; validFrom: Date | null; validUntil: Date | null; active: boolean };

/** Why a code does not apply to this paid type now (null: it does). `uses`: places that used it and still stand. */
export function promoRefusal(promo: PromoState, ticket: { id: string; kind: TicketKind }, uses: number, now: Date): 'event_promo_not_valid' | 'event_promo_used_up' | 'event_promo_not_for_ticket' | null {
  if (!promo.active) return 'event_promo_not_valid';
  if (promo.validFrom && now.getTime() < promo.validFrom.getTime()) return 'event_promo_not_valid';
  if (promo.validUntil && now.getTime() >= promo.validUntil.getTime()) return 'event_promo_not_valid';
  if (ticket.kind !== 'paid' || (promo.ticketTypeIds.length > 0 && !promo.ticketTypeIds.includes(ticket.id))) return 'event_promo_not_for_ticket';
  if (promo.maxUses !== null && uses >= promo.maxUses) return 'event_promo_used_up';
  return null;
}

/** The price after a code: the discount never takes it below zero. */
export function priceAfter(listPrice: string, currency: string, promo: { kind: PromoKind; value: string } | null): { list: string; discount: string; total: string } {
  const list = toMinor(listPrice, currency) ?? 0n;
  let discount = 0n;
  if (promo?.kind === 'percent') {
    const percent = BigInt(Math.trunc(Number(promo.value)));
    discount = (list * percent * 2n + 100n) / 200n; // half up
  } else if (promo?.kind === 'fixed') {
    discount = toMinor(promo.value, currency) ?? 0n;
  }
  if (discount > list) discount = list;
  return { list: fromMinor(list, currency), discount: fromMinor(discount, currency), total: fromMinor(list - discount, currency) };
}

// ------------------------------------------------------------------ refunds

/** A refund amount: more than zero, at most what is left of the order. */
export function readRefundAmount(raw: unknown, order: { total: string; refunded: string; currency: string }): { amount: string; full: boolean } | null {
  const left = (toMinor(order.total, order.currency) ?? 0n) - (toMinor(order.refunded, order.currency) ?? 0n);
  if (raw === undefined || raw === null || raw === '') return left > 0n ? { amount: fromMinor(left, order.currency), full: true } : null;
  const minor = typeof raw === 'string' ? toMinor(raw, order.currency) : null;
  if (minor === null || minor <= 0n || minor > left) return null;
  return { amount: fromMinor(minor, order.currency), full: minor === left };
}

// ------------------------------------------------------------------ signed links

function signed(secret: string, kind: string, tenantId: string, id: string): string {
  return createHmac('sha256', secret).update(`${kind}:${tenantId}:${id}`).digest('base64url').slice(0, 32);
}

/** A signed link token for one record of one company (checkout pages, receipts). */
export function linkToken(secret: string, kind: 'mock-checkout' | 'mock-finance' | 'receipt', tenantId: string, id: string): string {
  return `${uuidToB64(tenantId)}.${uuidToB64(id)}.${signed(secret, kind, tenantId, id)}`;
}

export function readLinkToken(secret: string, kind: 'mock-checkout' | 'mock-finance' | 'receipt', token: unknown): { tenantId: string; id: string } | null {
  if (typeof token !== 'string' || token.length > 120) return null;
  const [tenant, record, signature, extra] = token.split('.');
  if (extra !== undefined || !tenant || !record || !signature) return null;
  const tenantId = b64ToUuid(tenant);
  const id = b64ToUuid(record);
  if (!tenantId || !id) return null;
  const expected = Buffer.from(signed(secret, kind, tenantId, id));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { tenantId, id };
}

/** The mock gateway's webhook secret of one company (derived from the API secret; mock only). */
export function mockGatewaySecret(secret: string, tenantId: string): string {
  return createHmac('sha256', secret).update(`mock-gateway-webhook:${tenantId}`).digest('hex');
}

/** R-2026-000123: the receipt number from the year (company zone) and the order's sequence. */
export function receiptNumber(year: string, seq: number | string): string {
  return `R-${year}-${String(seq).padStart(6, '0')}`;
}
