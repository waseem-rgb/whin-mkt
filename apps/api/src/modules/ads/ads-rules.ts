// M13-01, M13-02: what each ad platform allows and the rules of the ads module, with no database
// (unit-tested in ads-rules.test.ts).
//  - Platforms: Google Ads (YouTube through its video campaigns), Meta (Facebook / Instagram ads),
//    LinkedIn — the three of the M08-06 lead forms (AD_PLATFORMS in leads/ad-lead-providers.ts) — and
//    TikTok Ads (M20-08; no lead forms).
//  - Customer lists take only SHA-256 hashes of identifiers normalised the platform's way: emails
//    trimmed and lower-cased; phones in E.164 (Google: with "+", Meta: digits only); LinkedIn
//    matched audiences take emails only here.
//  - Look-alikes: Meta "lookalike" (1–10 % of a country), Google "similar segment" and LinkedIn
//    "predictive audience" in the mocks (WD-175: what each real platform offers is checked when the
//    live providers are built).
import { createHash } from 'node:crypto';
import type { AdPlatform as LeadAdPlatform } from '../leads/ad-lead-providers.js';

/** The lead forms' three platforms and TikTok Ads (M20-08). */
export type AdPlatform = LeadAdPlatform | 'tiktok';
/** The lead forms' AD_PLATFORMS and TikTok (a copy: the seed loads this file without the leads module). */
export const AD_PLATFORMS = ['meta', 'google', 'linkedin', 'tiktok'] as const satisfies readonly AdPlatform[];

export function isAdPlatform(value: unknown): value is AdPlatform {
  return typeof value === 'string' && (AD_PLATFORMS as readonly string[]).includes(value);
}

export type PlatformRules = {
  /** The OAuth scopes the mock consent screen shows (the platforms' real scope names). */
  scopes: readonly string[];
  /** Short tokens with a refresh token (minutes), or long ones without (days). */
  token: { refresh: true; minutes: number } | { refresh: false; days: number };
  /** Identifiers a customer list takes. */
  identifiers: readonly ('email' | 'phone')[];
  /** How the platform wants a phone before hashing. */
  phoneFormat: 'e164_plus' | 'e164_digits';
  /** The platform's look-alike, if any: its own name for it and the sizes it takes. */
  lookalike: { kind: 'lookalike' | 'similar' | 'predictive'; percents: readonly number[] } | null;
  /** Vendor words that mean a hand-entered spend line is this platform's bill (WD-172). */
  vendorWords: readonly string[];
  /** The vendor written on synced spend entries. */
  vendor: string;
};

export const PLATFORM_RULES: Record<AdPlatform, PlatformRules> = {
  google: {
    scopes: ['https://www.googleapis.com/auth/adwords'],
    token: { refresh: true, minutes: 60 },
    identifiers: ['email', 'phone'],
    phoneFormat: 'e164_plus',
    lookalike: { kind: 'similar', percents: [1, 5, 10] },
    vendorWords: ['google'],
    vendor: 'Google Ads',
  },
  meta: {
    scopes: ['ads_read', 'ads_management', 'business_management'],
    token: { refresh: false, days: 60 },
    identifiers: ['email', 'phone'],
    phoneFormat: 'e164_digits',
    lookalike: { kind: 'lookalike', percents: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    vendorWords: ['meta', 'facebook', 'instagram'],
    vendor: 'Meta ads',
  },
  linkedin: {
    scopes: ['r_ads', 'r_ads_reporting', 'rw_dmp_segments'],
    token: { refresh: true, minutes: 60 * 24 * 60 },
    identifiers: ['email'],
    phoneFormat: 'e164_plus',
    lookalike: { kind: 'predictive', percents: [1] },
    vendorWords: ['linkedin'],
    vendor: 'LinkedIn ads',
  },
  // M20-08: TikTok's advertiser tokens last until the access is taken back (shown as a year here).
  tiktok: {
    scopes: ['Ad account management', 'Ads management', 'Reporting', 'Audience management'],
    token: { refresh: false, days: 365 },
    identifiers: ['email', 'phone'],
    phoneFormat: 'e164_plus',
    lookalike: { kind: 'lookalike', percents: [1, 5, 10] },
    vendorWords: ['tiktok'],
    vendor: 'TikTok ads',
  },
};

/** WD-171: days the first sync reads, and days every later sync reads again (platforms restate recent days). */
export const FIRST_SYNC_DAYS = 30;
export const RESYNC_DAYS = 7;
/** WD-185: the most days a sync reads back after an outage. */
export const CATCH_UP_DAYS = 90;
/** WD-171: the daily sync runs from this hour, company time. */
export const SYNC_HOUR = 6;
/** WD-174: audiences are refreshed every day from this hour, company time. */
export const AUDIENCE_REFRESH_HOUR = 5;
/** Days before a token without refresh ends that the Inbox is told (as M12, WD-148). */
export const EXPIRY_WARNING_DAYS = 7;
/** Minutes the account picker waits for a choice. */
export const GRANT_MINUTES = 30;
/** The mocks' smallest matched source for a look-alike (real platforms ask for more: KNOWN_GAPS). */
export const MOCK_LOOKALIKE_MIN = 5;

// ------------------------------------------------------------------ hashing

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** An email the platforms' way (trimmed, lower case), or null when it is not an email. */
export function normaliseAdEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254 ? email : null;
}

/** A stored E.164 phone ("+919812345678") the platform's way, or null when it is not one. */
export function normaliseAdPhone(value: string | null | undefined, platform: AdPlatform): string | null {
  if (!value) return null;
  const digits = value.trim().replace(/[\s()-]/g, '').replace(/^\+/, '');
  if (!/^[1-9][0-9]{6,14}$/.test(digits)) return null;
  return PLATFORM_RULES[platform].phoneFormat === 'e164_plus' ? `+${digits}` : digits;
}

export type ContactIdentifiers = { email: string | null; phone: string | null; whatsapp: string | null };
export type ConsentState = 'given' | 'withdrawn' | 'objected';

/** The country pack's rule for ad audiences (`ads.audiences`). */
export type AudienceConsentRule = {
  /** Purposes that must all be given (e.g. profiling: personalised advertising). */
  requires: readonly string[];
  /** Per identifier: it is sent only when one of these purposes is given. */
  identifiers: Record<'email' | 'phone', readonly string[]>;
};

/** WD-173 default when a pack has no `ads` section: the strictest reading. */
export const STRICT_AUDIENCE_RULE: AudienceConsentRule = { requires: ['profiling'], identifiers: { email: ['email'], phone: ['whatsapp', 'sms'] } };

export type MemberHashes = { emailHash: string | null; phoneHash: string | null; phone2Hash: string | null };
export type Eligibility = { ok: true; hashes: MemberHashes } | { ok: false; reason: 'no_consent' | 'no_identifier' };

/** WD-184: the consent purpose each mobile number needs (its own channel): the phone SMS, the WhatsApp number WhatsApp. */
export const NUMBER_PURPOSE = { phone: 'sms', whatsapp: 'whatsapp' } as const;

/**
 * Whether a contact may be in an ad audience on this platform, and the hashes to send. Never
 * returns a plain identifier. A purpose counts only when its latest record is "given".
 * WD-184: each number goes only with the consent of its own channel (and only when the pack lets
 * that purpose stand for the phone identifier): the phone number with SMS consent, the WhatsApp
 * number (whatsapp, else phone, as WhatsApp messages are sent) with WhatsApp consent; both when
 * both (one hash when they are the same number; the second number's hash is phone2Hash).
 */
export function eligibility(contact: ContactIdentifiers, consents: ReadonlyMap<string, ConsentState>, rule: AudienceConsentRule, platform: AdPlatform): Eligibility {
  if (!rule.requires.every((purpose) => consents.get(purpose) === 'given')) return { ok: false, reason: 'no_consent' };
  const kinds = PLATFORM_RULES[platform].identifiers;
  const given = (purpose: string) => consents.get(purpose) === 'given';
  const emailValue = normaliseAdEmail(contact.email);
  const phoneValue = normaliseAdPhone(contact.phone, platform);
  // The WhatsApp number is the one WhatsApp messages go to (as the Compliance guard): whatsapp, else phone.
  const whatsappValue = normaliseAdPhone(contact.whatsapp ?? contact.phone, platform);
  const numberOk = (field: 'phone' | 'whatsapp') => kinds.includes('phone') && rule.identifiers.phone.includes(NUMBER_PURPOSE[field]) && given(NUMBER_PURPOSE[field]);
  const email = kinds.includes('email') && rule.identifiers.email.some(given) ? emailValue : null;
  // The consented numbers, each once: the phone (SMS) first, then the WhatsApp number.
  const numbers = [...new Set([numberOk('phone') ? phoneValue : null, numberOk('whatsapp') ? whatsappValue : null].filter((value): value is string => value !== null))];
  if (!email && numbers.length === 0) {
    const any = (kinds.includes('email') && emailValue !== null) || (kinds.includes('phone') && (phoneValue !== null || whatsappValue !== null));
    return { ok: false, reason: any ? 'no_consent' : 'no_identifier' };
  }
  return { ok: true, hashes: { emailHash: email ? sha256(email) : null, phoneHash: numbers[0] ? sha256(numbers[0]) : null, phone2Hash: numbers[1] ? sha256(numbers[1]) : null } };
}

/** Every hash of a member (no repeats). */
export function memberHashList(hashes: MemberHashes): string[] {
  return [...new Set([hashes.emailHash, hashes.phoneHash, hashes.phone2Hash].filter((hash): hash is string => hash !== null))];
}

/** Whether two members hold the same hashes. */
export function sameHashes(a: MemberHashes, b: MemberHashes): boolean {
  return a.emailHash === b.emailHash && a.phoneHash === b.phoneHash && a.phone2Hash === b.phone2Hash;
}

/** What changes between who the platform has and who should be there now. */
export function audienceDiff(current: ReadonlyMap<string, MemberHashes>, wanted: ReadonlyMap<string, MemberHashes>) {
  const add: { contactId: string; hashes: MemberHashes }[] = [];
  const remove: { contactId: string; hashes: MemberHashes }[] = [];
  const replace: { contactId: string; before: MemberHashes; after: MemberHashes }[] = [];
  for (const [contactId, hashes] of wanted) {
    const before = current.get(contactId);
    if (!before) add.push({ contactId, hashes });
    else if (!sameHashes(before, hashes)) replace.push({ contactId, before, after: hashes });
  }
  for (const [contactId, hashes] of current) if (!wanted.has(contactId)) remove.push({ contactId, hashes });
  return { add, remove, replace };
}

// ------------------------------------------------------------------ spend

/**
 * The days a sync reads (WD-185, changes WD-171), always up to yesterday: an account that never
 * synced successfully reads FIRST_SYNC_DAYS; later, from the day after its last good day, but at
 * least the last RESYNC_DAYS (platforms restate recent days) and at most CATCH_UP_DAYS back.
 */
export function syncWindow(today: string, lastGoodDay: string | null, firstDays = FIRST_SYNC_DAYS): { from: string; to: string } {
  const to = addDays(today, -1);
  if (!lastGoodDay) return { from: addDays(to, -(firstDays - 1)), to };
  const resync = addDays(to, -(RESYNC_DAYS - 1));
  const missed = addDays(lastGoodDay, 1);
  const from = missed < resync ? missed : resync;
  const oldest = addDays(to, -(CATCH_UP_DAYS - 1));
  return { from: from < oldest ? oldest : from, to };
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whether a hand-entered or imported spend line is this platform's bill (its vendor names it). */
export function vendorIsPlatform(vendor: string, platform: AdPlatform): boolean {
  const text = vendor.toLowerCase();
  return PLATFORM_RULES[platform].vendorWords.some((word) => text.includes(word));
}

/** "2026-11" of a day. */
export const monthOf = (day: string) => day.slice(0, 7);

/** The local date and hour of a moment in a time zone. */
export function localDayHour(at: Date, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** A decimal amount string with at most 4 places, as numeric(18, 4) keeps it. */
export function amountOf(minorUnits: number, places = 2): string {
  const sign = minorUnits < 0 ? '-' : '';
  const value = Math.abs(Math.round(minorUnits));
  const whole = Math.floor(value / 10 ** places);
  const fraction = String(value % 10 ** places).padStart(places, '0');
  return `${sign}${whole}.${fraction}`;
}
