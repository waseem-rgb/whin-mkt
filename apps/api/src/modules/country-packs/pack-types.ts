// M00-07: the shape of a country pack (data, one JSON file per country in ./packs) and of one
// intended send that the rules engine checks. See docs/integrations/country-packs.md.

export const CHANNELS = ['email', 'sms', 'whatsapp', 'push'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Email, SMS and push use the first three; WhatsApp uses Meta's categories. */
export const CATEGORIES_BY_CHANNEL: Record<Channel, readonly string[]> = {
  email: ['promotional', 'transactional', 'service'],
  sms: ['promotional', 'transactional', 'service'],
  push: ['promotional', 'transactional', 'service'],
  whatsapp: ['marketing', 'utility', 'authentication', 'service'],
};
export const CATEGORIES = ['promotional', 'transactional', 'service', 'marketing', 'utility', 'authentication'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CONSENT_STATUSES = ['given', 'withdrawn', 'objected'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export type Outcome = 'pass' | 'warn' | 'block';

/** Text in the three product languages. */
export type LocalText = { en: string; ar: string; hi: string };

export type Law = {
  id: string;
  name: string;
  /** Short plain-words note on what it means for marketing. */
  notes: string;
  /** Official source by name (and a link where we have one). */
  source: { name: string; url?: string };
  inForceFrom?: string;
  phases?: Array<{ from: string; description: string }>;
  /** True while parts are still pending (e.g. executive regulations). */
  pending?: boolean;
};

export type HolidayDate = { year: number; start: string; end?: string; approximate: boolean };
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
  /** Law id from `laws` this rule comes from. */
  law?: string;
  /** Which sends the rule looks at. Missing = every channel / category. */
  when?: { channels?: Channel[]; categories?: Category[] };
  /** Overrides the rule type's usual outcome when it fails (e.g. `warn` instead of `block`). */
  outcome?: 'warn' | 'block';
  /** Parameters; a string starting with `@` points into the pack (e.g. `@quietHours.promotional`). */
  params?: Record<string, unknown> | string;
};

/** A pack as stored in its JSON file. Sections other than `rules` describe the country; rules read them via `@` links. */
export type CountryPack = {
  code: string;
  name: LocalText;
  currency: string;
  timeZone: string;
  languages: string[];
  defaultLanguage: string;
  numberGrouping: 'lakh' | 'international';
  tax: { label: string; note: string };
  laws: Law[];
  jurisdictions: Array<{ code: string; name: string; lawIds: string[] }>;
  consent: { purposes: Array<{ purpose: string; basis: string; note: string }> };
  quietHours: Record<string, { start: string; end: string; timeZone?: string; channels: Channel[]; note?: string }>;
  dndRegistries: Array<{ id: string; name: string; channels: Channel[] }>;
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
