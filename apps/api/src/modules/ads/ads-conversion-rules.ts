// M13-03: the rules of offline conversions, with no database (unit-tested in ads-conversion-rules.test.ts).
//  - Events: lead (the lead came in), qualified (handed to sales: SQL), won, paid (a paid WHIN-Finance
//    invoice of the won lead, only when Finance is linked: ADR-0002).
//  - Who: a lead is sent to an ad account of its brand only when it came from that platform (its
//    click id, the platform's lead form, or a UTM source naming the platform: WD-179), and only
//    with the consent the country pack asks (`ads.conversions`, WD-177): personalised advertising
//    (profiling) given; the email hash with email consent, each phone number's hash with its own
//    channel's consent (the phone with SMS, the WhatsApp number with WhatsApp: WD-184), the click id with profiling. Identifiers are normalised and hashed with SHA-256 as
//    for audiences (WD-173); plain details never leave WHIN-MKT and are never logged or kept.
//  - Dedupe: each event has one id (whin-<lead>-<event>[-<invoice>]) that the platform also gets.
//  - Retries: a temporary failure is tried again after 5 min, 30 min, 2 h and 12 h; then it fails.
import { type AdPlatform, type AudienceConsentRule, type ConsentState, eligibility, normaliseAdEmail, PLATFORM_RULES, sha256 } from './ads-rules.js';

export const CONVERSION_EVENTS = ['lead', 'qualified', 'won', 'paid'] as const;
export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];

export function isConversionEvent(value: unknown): value is ConversionEvent {
  return typeof value === 'string' && (CONVERSION_EVENTS as readonly string[]).includes(value);
}

/** The click id each platform puts on its ad links. */
export const CLICK_ID_OF: Record<AdPlatform, 'gclid' | 'fbclid' | 'li_fat_id' | 'ttclid'> = { google: 'gclid', meta: 'fbclid', linkedin: 'li_fat_id', tiktok: 'ttclid' };

/** UTM sources that name a platform (lower case, whole word). */
const SOURCE_WORDS: Record<AdPlatform, readonly string[]> = { google: ['google', 'adwords', 'gads'], meta: ['facebook', 'instagram', 'meta', 'fb', 'ig'], linkedin: ['linkedin', 'li'], tiktok: ['tiktok', 'tt'] };

/** WD-179: the days after which a platform no longer takes a conversion (mock values; checked when live). */
export const CONVERSION_WINDOW_DAYS: Record<AdPlatform, number> = { google: 90, meta: 62, linkedin: 90, tiktok: 28 };

/** Each platform's name for the four events (Google conversion actions, Meta events, LinkedIn conversion rules). */
export const PLATFORM_EVENT_NAMES: Record<AdPlatform, Record<ConversionEvent, string>> = {
  google: { lead: 'whin_lead', qualified: 'whin_qualified_lead', won: 'whin_won_deal', paid: 'whin_paid_invoice' },
  meta: { lead: 'Lead', qualified: 'QualifiedLead', won: 'ConvertedLead', paid: 'Purchase' },
  linkedin: { lead: 'LEAD', qualified: 'QUALIFIED_LEAD', won: 'CLOSED_WON', paid: 'PURCHASE' },
  tiktok: { lead: 'SubmitForm', qualified: 'Contact', won: 'PlaceAnOrder', paid: 'CompletePayment' },
};

/** The API each platform's conversions go through (shown on the screen and in the log). */
export const CONVERSION_API: Record<AdPlatform, string> = { google: 'Google Data Manager API', meta: 'Meta Conversions API', linkedin: 'LinkedIn Conversions API', tiktok: 'TikTok Events API' };

/** Minutes before the next try after a temporary failure (index = attempts so far − 1). */
export const RETRY_MINUTES = [5, 30, 120, 720] as const;
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
/** Uploads failing in a row before the Inbox is told. */
export const ALERT_AFTER_FAILED_UPLOADS = 3;
/** The most events in one upload. */
export const UPLOAD_BATCH = 200;

/** Per-event codes the platform will never accept on a retry. */
const FINAL_CODES = new Set(['invalid_click_id', 'invalid_hash', 'no_identifier', 'too_old', 'event_unknown']);
export const isFinalCode = (code: string) => FINAL_CODES.has(code);

/** When to try again after `attempts` failed tries; null: give up. */
export function nextAttempt(attempts: number, now: Date, code: string): Date | null {
  if (isFinalCode(code) || attempts >= MAX_ATTEMPTS) return null;
  const minutes = RETRY_MINUTES[Math.max(0, attempts - 1)] ?? RETRY_MINUTES.at(-1)!;
  return new Date(now.getTime() + minutes * 60_000);
}

/** The dedupe id of an event (the platform gets it too). Lowercase, no personal data. */
export function conversionEventId(leadId: string, event: ConversionEvent, invoiceId?: string | null): string {
  const extra = event === 'paid' && invoiceId ? `-${invoiceId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60)}` : '';
  return `whin-${leadId.toLowerCase()}-${event}${extra}`;
}

export type LeadSignals = { clickIds: Record<string, string>; adPlatform: string | null; utmSource: string | null };

/** WD-179: whether a lead came from this platform (its click id, its lead form, or its UTM source). */
export function cameFrom(lead: LeadSignals, platform: AdPlatform): boolean {
  if (lead.clickIds[CLICK_ID_OF[platform]]) return true;
  if (lead.adPlatform === platform) return true;
  const source = (lead.utmSource ?? '').toLowerCase();
  return source.split(/[^a-z0-9]+/).some((word) => SOURCE_WORDS[platform].includes(word));
}

/** WD-177 default when a pack has no `ads.conversions`: the strictest reading (as audiences). */
export const STRICT_CONVERSION_RULE: AudienceConsentRule = { requires: ['profiling'], identifiers: { email: ['email'], phone: ['whatsapp', 'sms'] } };

export type ConversionIdentity = { emailHash: string | null; phoneHash: string | null; phone2Hash: string | null; clickId: string | null };
export type ConversionEligibility = { ok: true; identity: ConversionIdentity; matchedWith: string[] } | { ok: false; reason: 'no_consent' | 'no_identifier' };

/**
 * What may be sent for a person on a platform: hashes of the consented identifiers and the click
 * id, or why nothing may be sent. Never returns a plain email or phone.
 */
export function conversionIdentity(
  contact: { email: string | null; phone: string | null; whatsapp: string | null },
  consents: ReadonlyMap<string, ConsentState>,
  rule: AudienceConsentRule,
  platform: AdPlatform,
  clickIds: Record<string, string>,
): ConversionEligibility {
  if (!rule.requires.every((purpose) => consents.get(purpose) === 'given')) return { ok: false, reason: 'no_consent' };
  const answer = eligibility(contact, consents, rule, platform);
  const clickId = clickIds[CLICK_ID_OF[platform]] ?? null;
  const emailHash = answer.ok ? answer.hashes.emailHash : null;
  const phoneHash = answer.ok ? answer.hashes.phoneHash : null;
  const phone2Hash = answer.ok ? answer.hashes.phone2Hash : null;
  if (!emailHash && !phoneHash && !clickId) return { ok: false, reason: answer.ok ? 'no_identifier' : answer.reason };
  const matchedWith = [emailHash ? 'email' : null, phoneHash ? 'phone' : null, clickId ? 'click_id' : null].filter((item): item is string => item !== null);
  return { ok: true, identity: { emailHash, phoneHash, phone2Hash, clickId }, matchedWith };
}

export type OutgoingConversion = { eventId: string; event: ConversionEvent; occurredAt: Date; value: string | null; currency: string | null; identity: ConversionIdentity };

/**
 * The request body each platform's API takes (the shapes of the Google Data Manager API
 * `events:ingest`, the Meta Conversions API and the LinkedIn Conversions API), hashes only.
 */
export function conversionPayload(platform: AdPlatform, account: { externalId: string }, events: OutgoingConversion[]): Record<string, unknown> {
  const names = PLATFORM_EVENT_NAMES[platform];
  if (platform === 'google')
    return {
      destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: account.externalId.replace(/-/g, '') } }],
      encoding: 'HEX',
      events: events.map((item) => ({
        transactionId: item.eventId,
        eventTimestamp: item.occurredAt.toISOString(),
        conversionAction: names[item.event],
        ...(item.value !== null && { conversionValue: Number(item.value), currency: item.currency }),
        userData: { userIdentifiers: [...(item.identity.emailHash ? [{ emailAddress: item.identity.emailHash }] : []), ...[item.identity.phoneHash, item.identity.phone2Hash].filter((hash): hash is string => hash !== null).map((hash) => ({ phoneNumber: hash }))] },
        ...(item.identity.clickId && { adIdentifiers: { gclid: item.identity.clickId } }),
      })),
    };
  if (platform === 'meta')
    return {
      data: events.map((item) => ({
        event_name: names[item.event],
        event_time: Math.floor(item.occurredAt.getTime() / 1000),
        event_id: item.eventId,
        action_source: 'system_generated',
        user_data: {
          ...(item.identity.emailHash && { em: [item.identity.emailHash] }),
          ...(item.identity.phoneHash && { ph: [item.identity.phoneHash, ...(item.identity.phone2Hash ? [item.identity.phone2Hash] : [])] }),
          ...(item.identity.clickId && { fbc: `fb.1.${item.occurredAt.getTime()}.${item.identity.clickId}` }),
        },
        ...(item.value !== null && { custom_data: { value: Number(item.value), currency: item.currency } }),
      })),
    };
  return {
    elements: events.map((item) => ({
      conversion: `urn:lla:llaPartnerConversion:${names[item.event]}`,
      conversionHappenedAt: item.occurredAt.getTime(),
      eventId: item.eventId,
      ...(item.value !== null && { conversionValue: { currencyCode: item.currency, amount: item.value } }),
      user: {
        userIds: [
          ...(item.identity.emailHash ? [{ idType: 'SHA256_EMAIL', idValue: item.identity.emailHash }] : []),
          ...(item.identity.clickId ? [{ idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: item.identity.clickId }] : []),
        ],
      },
    })),
  };
}

/** For tests: the hash a platform would get for this email. */
export const emailHashOf = (email: string) => sha256(normaliseAdEmail(email) ?? '');
export { PLATFORM_RULES };
