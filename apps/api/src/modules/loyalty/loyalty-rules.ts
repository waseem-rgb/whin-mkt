// M15-01, M15-02, M15-03: the loyalty rules that need no database. Points are whole numbers;
// amounts are decimal strings worked in scaled integers (never floating point).
import { createHash, createHmac, randomInt } from 'node:crypto';

/** "1499.50" → 14995000n (4 decimals). Null when not a plain non-negative decimal. */
export function toScaled(value: string, places = 4): bigint | null {
  if (typeof value !== 'string' || !/^\d{1,14}(\.\d{1,4})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 10n ** BigInt(places) + BigInt((fraction + '0000').slice(0, places));
}

export type EarnRule = {
  id: string;
  kind: 'amount' | 'product';
  points: number;
  perAmount: string | null;
  minAmount: string | null;
  maxAmount: string | null;
  matchField: 'item' | 'category' | null;
  matchText: string | null;
  multiplier: string;
  active: boolean;
};

export type Purchase = { amount: string; item?: string | null; category?: string | null };

const MULT = 100n;
const mult = (value: string) => toScaled(value, 2) ?? MULT;

/**
 * The points a purchase earns: the best matching amount band (points for every `perAmount`), times
 * the highest matching product multiplier, times the member's tier multiplier (rounded down), plus
 * the matching product bonuses (not multiplied).
 */
export function pointsFor(purchase: Purchase, rules: EarnRule[], tierMultiplier = '1'): { points: number; ruleIds: string[] } {
  const amount = toScaled(purchase.amount);
  if (amount === null) return { points: 0, ruleIds: [] };
  const used: string[] = [];
  let base = 0n;
  let baseRule: string | null = null;
  for (const rule of rules) {
    if (!rule.active || rule.kind !== 'amount' || !rule.perAmount) continue;
    const per = toScaled(rule.perAmount);
    if (!per || per <= 0n) continue;
    if (rule.minAmount !== null && amount < (toScaled(rule.minAmount) ?? 0n)) continue;
    if (rule.maxAmount !== null && amount >= (toScaled(rule.maxAmount) ?? 0n)) continue;
    const points = (amount / per) * BigInt(rule.points);
    if (points > base) {
      base = points;
      baseRule = rule.id;
    }
  }
  if (baseRule) used.push(baseRule);
  let productMult = MULT;
  let bonus = 0n;
  const text = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();
  for (const rule of rules) {
    if (!rule.active || rule.kind !== 'product' || !rule.matchText) continue;
    const wanted = text(rule.matchText);
    const matched = rule.matchField === 'category' ? text(purchase.category) === wanted : text(purchase.item).includes(wanted) && wanted.length > 0;
    if (!matched) continue;
    used.push(rule.id);
    bonus += BigInt(rule.points);
    const m = mult(rule.multiplier);
    if (m > productMult) productMult = m;
  }
  const total = (base * productMult * mult(tierMultiplier)) / (MULT * MULT) + bonus;
  return { points: Number(total > 100_000_000n ? 100_000_000n : total), ruleIds: used };
}

/** The points to take back for a refund of `refunded` out of `paid` (never more than what is left). */
export function pointsToReverse(earned: number, alreadyReversed: number, paid: string, refunded: string): number {
  const left = Math.max(0, earned - alreadyReversed);
  const total = toScaled(paid);
  const back = toScaled(refunded);
  if (!total || back === null) return 0;
  if (back >= total) return left;
  return Math.min(left, Number((BigInt(earned) * back) / total));
}

export type Tier = { id: string; minPoints: number; multiplier: string };

/** The highest tier whose threshold the points reach (null: none). */
export function tierFor<T extends Tier>(tiers: T[], points: number): T | null {
  let best: T | null = null;
  for (const tier of tiers) if (points >= tier.minPoints && (!best || tier.minPoints > best.minPoints)) best = tier;
  return best;
}

/**
 * Fixed expiry (first in, first out): the points that should have expired by `at` — the credits
 * expiring by then, less everything already taken out (redeemed, expired, reversed). Never negative.
 */
export function dueToExpire(entries: { points: number; expiresAt: Date | null }[], at: Date): number {
  let expiring = 0;
  let debits = 0;
  for (const entry of entries) {
    if (entry.points < 0) debits += -entry.points;
    else if (entry.expiresAt && entry.expiresAt.getTime() <= at.getTime()) expiring += entry.points;
  }
  return Math.max(0, expiring - debits);
}

// Codes: no 0/O, 1/I (read out over the phone, typed by staff).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** A member's referral code: 10 characters (50 bits). */
export const newReferralCode = () => randomCode(10);
export const REFERRAL_CODE = /^[A-HJ-NP-Z2-9]{10}$/;
/** A reward's single-use discount code. */
export const newDiscountCode = () => `LOY-${randomCode(8)}`;
export const DISCOUNT_CODE = /^LOY-[A-HJ-NP-Z2-9]{8}$/;

/** What is kept of a device id or address: an HMAC with the API secret (never the value). */
export function keyedHash(secret: string, kind: string, value: string): string {
  return createHmac('sha256', secret).update(`loyalty:${kind}:${value}`).digest('hex');
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** The company-local date (YYYY-MM-DD) of a moment. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Text in the language asked for, else English, else any. */
export function textIn(value: Record<string, string> | null | undefined, language: string): string {
  if (!value) return '';
  return value[language] || value.en || Object.values(value).find(Boolean) || '';
}

/** Fraud flags for a friend joining through a code (WD-208): conservative, they hold the reward for review. */
export function referralFlags(input: {
  sameDeviceAsOther: boolean;
  sameNetworkAsOther: boolean;
  sameHousehold: boolean;
  joinedLast24h: number;
  dailyLimit: number;
}): string[] {
  const flags: string[] = [];
  if (input.sameDeviceAsOther) flags.push('same_device');
  if (input.sameNetworkAsOther) flags.push('same_network');
  if (input.sameHousehold) flags.push('same_household');
  if (input.joinedLast24h >= input.dailyLimit) flags.push('velocity');
  return flags;
}
