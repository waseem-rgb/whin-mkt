// M00-07: the shape of a country pack (data, one JSON file per country in ./packs) and of one
// intended send that the rules engine checks. See docs/integrations/country-packs.md.

// M20: RCS, voice calls, direct (postal) mail and in-app messages beside the first four.
export const CHANNELS = ['email', 'sms', 'whatsapp', 'push', 'rcs', 'voice', 'mail', 'inapp'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Default categories per channel: email, SMS and push use the first three; WhatsApp uses Meta's
 * categories. A pack may list its own for a channel in `channels.<channel>.categories` (India's
 * SMS uses the TRAI DLT categories).
 */
export const CATEGORIES_BY_CHANNEL: Record<Channel, readonly Category[]> = {
  email: ['promotional', 'transactional', 'service'],
  sms: ['promotional', 'transactional', 'service'],
  push: ['promotional', 'transactional', 'service'],
  whatsapp: ['marketing', 'utility', 'authentication', 'service'],
  rcs: ['promotional', 'transactional', 'service'],
  voice: ['promotional', 'transactional', 'service'],
  mail: ['promotional', 'transactional', 'service'],
  inapp: ['promotional', 'transactional', 'service'],
};
export const CATEGORIES = [
  'promotional',
  'transactional',
  'service',
  'service-explicit',
  'service-implicit',
  'marketing',
  'utility',
  'authentication',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CONSENT_STATUSES = ['given', 'withdrawn', 'objected'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export type Outcome = 'pass' | 'warn' | 'block';

/** M11-02: the words of the cookie consent banner. */
export const BANNER_TEXT_KEYS = ['title', 'body', 'acceptAll', 'rejectAll', 'customise', 'save', 'necessary', 'necessaryText', 'analytics', 'analyticsText', 'marketing', 'marketingText', 'policyLink', 'settingsLink'] as const;
export type BannerTextKey = (typeof BANNER_TEXT_KEYS)[number];

/** Text in the three product languages. */
export type LocalText = { en: string; ar: string; hi: string };

export type Law = {
  id: string;
  name: string;
  /** Short plain-words note on what it means for marketing. */
  notes: string;
  /** Official source by name (and a link where we have one). */
  source: { name: string; url?: string };
  /** Further sources (e.g. law-firm summaries of a resolution). */
  moreSources?: Array<{ name: string; url?: string }>;
  inForceFrom?: string;
  phases?: Array<{ from: string; description: string }>;
  /** True while parts are still pending (e.g. executive regulations). */
  pending?: boolean;
};

/** `approximate: false` only for dates fixed by law or officially announced (`confirmedBy`). */
export type HolidayDate = { year: number; start: string; end?: string; approximate: boolean; confirmedBy?: string };
export type Holiday = {
  id: string;
  name: LocalText;
  kind: 'holiday' | 'festival' | 'season' | 'shopping';
  dates: HolidayDate[];
  note?: string;
};

export type RuleEntry = {
  /** Stable id, e.g. `ae.sms.ad-prefix`. */
  id: string;
  /** A rule type from the registry in rules.ts (generic, reused by every pack). */
  type: string;
  /** Law id from `laws` this rule comes from… */
  law?: string;
  /** …or, when it is not law, the policy it comes from (exactly one of `law` / `policy`). */
  policy?: (typeof POLICIES)[number];
  /** Which sends the rule looks at. Missing = every channel / category. */
  when?: { channels?: Channel[]; categories?: Category[] };
  /** Overrides the rule type's usual outcome when it fails (e.g. `warn` instead of `block`). */
  outcome?: 'warn' | 'block';
  /** Parameters; a string starting with `@` points into the pack (e.g. `@quietHours.promotional`). */
  params?: Record<string, unknown> | string;
};

/** Rules that are not law: WHIN-MKT's own product policy, or the platform's (Meta) rules. */
export const POLICIES = ['product-policy', 'meta-whatsapp-policy'] as const;

/** What to do when the recipient's own time zone is outside a window: nothing, warn or block. */
export const RECIPIENT_ZONE_MODES = ['off', 'warn', 'block'] as const;

/** A pack as stored in its JSON file. Sections other than `rules` describe the country; rules read them via `@` links. */
export type CountryPack = {
  code: string;
  name: LocalText;
  currency: string;
  timeZone: string;
  languages: string[];
  defaultLanguage: string;
  numberGrouping: 'lakh' | 'international';
  /** M00-11: a new company's fiscal year starts in this month (1 = January … 12 = December). */
  fiscalYearStartMonth: number;
  tax: {
    label: string;
    note: string;
    /** M14-02: the name of the company's tax registration number on receipts (GSTIN, TRN). */
    registrationLabel?: string;
    /**
     * M14-02: the rate of tax inside an event ticket's price (a decimal string, e.g. "18"), used
     * only to show the tax part on a standalone receipt (WD-196). WHIN-Finance works out its own.
     */
    eventTickets?: { rate: string; pricesIncludeTax: boolean; source: string; note: string };
  };
  laws: Law[];
  jurisdictions: Array<{ code: string; name: LocalText; lawIds: string[] }>;
  consent: { purposes: Array<{ purpose: string; label: LocalText; basis: string; note: string }> };
  /**
   * M08-01: the words of a form's consent boxes (`{brand}`, `{channel}`), the privacy-notice link,
   * each channel's name, and whether new forms confirm consent by email first (double opt-in).
   */
  forms?: {
    consentText: LocalText;
    noticeLinkText: LocalText;
    channelNames: Record<string, LocalText>;
    doubleOptInDefault: boolean;
    note: string;
  };
  /**
   * M08-03: the brand's site script. When `analyticsConsentRequired`, page views are reported only
   * after the visitor's analytics consent (the site tells the script); the script never sets cookies.
   */
  tracking?: {
    analyticsConsentRequired: boolean;
    /** M11-01: without analytics consent, an anonymous count only (no id, no storage, no page, no UTM). */
    anonymousCountWithoutConsent?: boolean;
    /** M11-01: days visit-level data (visitors, events, link clicks) is kept. */
    retentionDays?: number;
    /** M11-02: days a cookie banner choice (its proof) is kept. */
    consentProofDays?: number;
    /** M11-02: the banner's default languages and words (`{brand}` may appear). */
    bannerLanguages?: string[];
    banner?: Record<BannerTextKey, LocalText>;
    note: string;
  };
  /**
   * M12-02: social posting. `bestTimes`: each network's default posting times in the company's time
   * zone (ISO weekdays, 1 = Monday), used until a brand has enough published posts of its own.
   * `promotionalWindowApplies`: whether public posts follow the promotional window (they are not
   * messages to a person, WD-150).
   */
  social?: {
    promotionalWindowApplies: boolean;
    bestTimes: Record<'facebook' | 'instagram' | 'linkedin' | 'x' | 'youtube', Array<{ days: number[]; time: string }>> & { tiktok?: Array<{ days: number[]; time: string }> };
    note: string;
  };
  /**
   * M13-02: ad audiences (customer lists sent to ad platforms as hashes). `requires`: ledger purposes
   * that must all be given; `identifiers`: per identifier, the purposes of which one must be given
   * for it to be sent (WD-173).
   */
  ads?: {
    audiences: { requires: string[]; identifiers: { email: string[]; phone: string[] } };
    /** M13-03: offline conversions (WD-177); missing: the strictest rule. */
    conversions?: { requires: string[]; identifiers: { email: string[]; phone: string[] } };
    note: string;
  };
  /** M01-05, M01-08: rights requests' response time; STOP / START keywords and their replies (`{brand}`). */
  privacy?: {
    rightsResponseDays: number;
    rightsResponseNote: string;
    /** M19-03: how long the event log keeps a person's actions (days), and why. */
    eventRetentionDays: number;
    eventRetentionNote: string;
    optOutKeywords: { stop: string[]; start: string[] };
    reOptInByKeyword: boolean;
    keywordReplies: { optOut: LocalText; optIn: LocalText };
  };
  /** Daily windows. Which channels and categories a window covers is set only by the rules that link to it. */
  quietHours: Record<
    string,
    { start: string; end: string; timeZone?: string; recipientTimeZone?: (typeof RECIPIENT_ZONE_MODES)[number]; note?: string }
  >;
  dndRegistries: Array<{ id: string; name: string }>;
  channels: Partial<Record<Channel, Record<string, unknown>>>;
  rateCards: Record<string, unknown>;
  holidays: Holiday[];
  /** Other sections a pack may add for its rules to link to (e.g. `consumerProtection`). */
  consumerProtection?: Record<string, unknown>;
  rules: RuleEntry[];
};

/** A rule with its `@` links resolved and its parameters checked: what the engine runs. */
export type LoadedRule = Omit<RuleEntry, 'params'> & { params: unknown };
export type LoadedPack = Omit<CountryPack, 'rules'> & { rules: LoadedRule[] };

/** One intended message, as the caller describes it. */
export type Send = {
  channel: Channel;
  category: Category;
  /** When it will go out (ISO 8601). Missing = now. */
  scheduledAt?: string;
  recipient: {
    country: string;
    timeZone?: string;
    consents?: Array<{ purpose: string; status: ConsentStatus }>;
    /** On the country's do-not-disturb / do-not-call registry. Missing = not checked yet. */
    dndRegistered?: boolean;
  };
  sender?: {
    smsSenderId?: string;
    dltEntityId?: string;
    dltHeaderId?: string;
    dltTemplateId?: string;
    emailFrom?: string;
    hasUnsubscribeLink?: boolean;
    whatsappTemplateId?: string;
    whatsappTemplateCategory?: Category;
    whatsappTemplateLanguage?: string;
    hasOptOutButton?: boolean;
  };
  content?: { text?: string; language?: string };
  company: { country: string; jurisdiction?: string; hasLocalEntity?: boolean };
};

export type Reason = { rule: string; outcome: 'warn' | 'block'; code: string; params: Record<string, string | number> };
export type CheckResult = { pack: string; outcome: Outcome; reasons: Reason[]; checked: string[]; at: string };

/**
 * M01-05, M01-08: a pack's privacy section, or the conservative defaults when a pack has none yet
 * (30 days to answer; STOP / UNSUBSCRIBE only; no re-opt-in by keyword; English-only replies).
 */
export function privacyOf(pack: Pick<CountryPack, 'privacy'>): NonNullable<CountryPack['privacy']> {
  if (pack.privacy) return pack.privacy;
  const optOut = 'You will no longer get marketing messages from {brand} on this channel.';
  const optIn = 'You will get marketing messages from {brand} on this channel again.';
  return {
    rightsResponseDays: 30,
    rightsResponseNote: 'Default: the pack has no privacy section yet.',
    eventRetentionDays: 730,
    eventRetentionNote: 'Default: the pack has no privacy section yet.',
    optOutKeywords: { stop: ['stop', 'unsubscribe'], start: ['start'] },
    reOptInByKeyword: false,
    keywordReplies: { optOut: { en: optOut, ar: optOut, hi: optOut }, optIn: { en: optIn, ar: optIn, hi: optIn } },
  };
}
