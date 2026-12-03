// M01-01, M01-03, M01-04: the contact, consent and notice shapes the API answers, and helpers the
// contact screens share.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import type { Locale } from '@/i18n/locale-basics';

export const PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
export type Purpose = (typeof PURPOSES)[number];
export const CONSENT_STATES = ['given', 'withdrawn', 'objected'] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];
export type ConsentSummary = Record<Purpose, ConsentState | null>;

export type Contact = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  language: Locale;
  city: string | null;
  country: string | null;
  companyName: string | null;
  source: string;
  ownerId: string | null;
  owner: { id: string; name: string } | null;
  tags: string[];
  brandIds: string[];
  custom: Record<string, string>;
  status: 'active' | 'archived';
  mergedInto: string | null;
  consents: ConsentSummary;
  crm: { status: 'not_linked' | 'pending' | 'synced' | 'failed'; id: string | null; syncedAt: string | null };
  sample: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ContactPage = { items: Contact[]; total: number; nextCursor: string | null };

export type CustomField = {
  id: string;
  key: string;
  labels: { en: string; ar: string | null; hi: string | null };
  type: 'text' | 'number' | 'date' | 'select';
  options: string[];
  required: boolean;
  status: 'active' | 'archived';
};

export type ConsentRecord = {
  id: string;
  purpose: Purpose;
  status: ConsentState;
  source: string;
  occurredAt: string;
  recordedAt: string;
  notice: { id: string; language: Locale; version: number } | null;
  language: Locale | null;
  ip: string | null;
  userAgent: string | null;
  proof: string | null;
  recordedBy: string | null;
  copiedFrom: string | null;
};

export type ContactEvent = {
  id: string;
  type: string;
  occurredAt: string;
  channel: string | null;
  summary: Record<string, unknown>;
  source: string;
  amount: { amount: string; currency: string } | null;
};

export type NoticeVersion = {
  id: string;
  language: Locale;
  version: number;
  title: string;
  body: string;
  effectiveFrom: string;
  status: 'draft' | 'published';
  publishedAt: string | null;
  current: boolean;
  createdAt: string;
  updatedAt: string;
};

export type NoticesOverview = {
  items: NoticeVersion[];
  requiredLanguages: Locale[];
  missingLanguages: Locale[];
  publicUrls: Record<Locale, string>;
};

export type OlderConsent = {
  contactId: string;
  displayName: string;
  purpose: Purpose;
  language: Locale;
  consentedVersion: number;
  currentVersion: number;
  occurredAt: string;
};

export type DuplicatePair = { reason: 'email' | 'phone' | 'whatsapp' | 'name_city'; a: Contact; b: Contact };

/** Handbook status words: given = success, withdrawn = neutral, objected = error, none = warning. */
export const CONSENT_TONES: Record<ConsentState | 'none', Tone> = { given: 'success', withdrawn: 'neutral', objected: 'error', none: 'warning' };

export const purposeKey = (purpose: Purpose) => `contacts.purpose.${purpose.replaceAll('_', '-')}` as MessageKey;
export const consentKey = (state: ConsentState | null) => `contacts.consent.${state ?? 'none'}` as MessageKey;
/** Catalogue keys use hyphens where API codes use underscores. */
export const keyPart = (code: string) => code.replaceAll('_', '-');
export const sourceKey = (source: string) => `contacts.consentSource.${keyPart(source)}` as MessageKey;
export const eventKey = (type: string) => `contacts.event.${keyPart(type)}` as MessageKey;

/** The custom field's label in the person's language (English when not translated). */
export function fieldLabel(field: Pick<CustomField, 'labels'>, locale: Locale): string {
  return field.labels[locale] || field.labels.en;
}

/** The list's query, as the page address holds it. */
export type ContactQuery = { q: string; tag: string; brand: string; source: string; consentPurpose: Purpose; consentState: string; sort: string; /** M01-06: in a list or segment. */ segment: string };

export function contactQueryOf(params: Record<string, string | string[] | undefined>): ContactQuery {
  const one = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : '');
  const purpose = one('purpose');
  return {
    q: one('q'),
    tag: one('tag'),
    brand: one('brand'),
    source: one('source'),
    consentPurpose: (PURPOSES as readonly string[]).includes(purpose) ? (purpose as Purpose) : 'email',
    consentState: [...CONSENT_STATES, 'none'].includes(one('consent')) ? one('consent') : '',
    sort: ['name', 'created', 'updated'].includes(one('sort')) ? one('sort') : 'name',
    segment: /^[0-9a-f-]{36}$/i.test(one('segment')) ? one('segment') : '',
  };
}

/** The API address for a list query (and a page cursor). */
export function contactsApiPath(query: ContactQuery, cursor?: string | null): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.tag) params.set('tag', query.tag);
  if (query.brand) params.set('brand', query.brand);
  if (query.source) params.set('source', query.source);
  if (query.consentState) params.set(`consent.${query.consentPurpose}`, query.consentState);
  if (query.segment) params.set('segment', query.segment);
  params.set('sort', query.sort);
  params.set('limit', '50');
  if (cursor) params.set('cursor', cursor);
  return `/v1/contacts?${params.toString()}`;
}

/** The page address for a list query. */
export function contactsHref(query: ContactQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.tag) params.set('tag', query.tag);
  if (query.brand) params.set('brand', query.brand);
  if (query.source) params.set('source', query.source);
  if (query.consentState) {
    params.set('purpose', query.consentPurpose);
    params.set('consent', query.consentState);
  }
  if (query.sort !== 'name') params.set('sort', query.sort);
  if (query.segment) params.set('segment', query.segment);
  const text = params.toString();
  return text ? `/audience?${text}` : '/audience';
}
