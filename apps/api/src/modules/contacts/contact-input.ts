// M01-01: checking what callers send for a contact. Phones become E.164 (libphonenumber-js, the
// company's country as the default region); emails lower case; custom values against definitions.
import { type CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';

export const CONTACT_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type ContactLanguage = (typeof CONTACT_LANGUAGES)[number];

export const PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
export type Purpose = (typeof PURPOSES)[number];
/**
 * M07-07: what the consent ledger can hold. Push consent is asked only by a brand's subscribe prompt
 * (and withdrawn by unsubscribing), so it is not one of the purposes people pick, import or filter on.
 */
export const LEDGER_PURPOSES = [...PURPOSES, 'push', /* M11-02: the cookie banner's choices of a known visitor */ 'site_analytics', 'site_marketing', /* M20: RCS, in-app messages, postal mail */ 'rcs', 'inapp', 'postal'] as const;
export type LedgerPurpose = (typeof LEDGER_PURPOSES)[number];
export const CONSENT_STATES = ['given', 'withdrawn', 'objected'] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];
export const CONSENT_SOURCES = ['form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export type CustomFieldType = 'text' | 'number' | 'date' | 'select';
export type CustomFieldDefinition = { key: string; type: CustomFieldType; options: string[]; required: boolean; status: 'active' | 'archived' };

/** What a contact holds, as the API takes it (after checking). */
export type ContactValues = {
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  language: ContactLanguage;
  city: string | null;
  country: string | null;
  companyName: string | null;
  source: string;
  ownerId: string | null;
  tags: string[];
  brandIds: string[];
  custom: Record<string, string>;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** An email in its stored form, or null when it is not an email. */
export function normaliseEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return EMAIL.test(email) && email.length <= 254 ? email : null;
}

/** A phone number in E.164 (+919812345678), or null when it is not a valid number. */
export function toE164(value: string, defaultCountry: string | null): string | null {
  const text = value.trim();
  if (!text) return null;
  const parsed = parsePhoneNumberFromString(text, (defaultCountry ?? undefined) as CountryCode | undefined);
  return parsed?.isValid() ? parsed.number : null;
}

/** The body as an object, refusing fields the caller may not set. */
export function objectWithOnly(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'bad_request');
  const unknown = Object.keys(body).filter((field) => !allowed.includes(field));
  if (unknown.length) throw ApiError.invalidFields(unknown.map((field) => ({ field, code: 'field_invalid' as const })));
  return body as Record<string, unknown>;
}

export const CONTACT_FIELDS = [
  'firstName',
  'lastName',
  'displayName',
  'email',
  'phone',
  'whatsapp',
  'language',
  'city',
  'country',
  'companyName',
  'source',
  'ownerId',
  'tags',
  'brandIds',
  'custom',
] as const;

/**
 * Checks a create (all fields, defaults filled) or an update (`current` given: only the fields sent
 * change). Throws 400 validation_failed with every problem at once.
 */
export function checkContact(
  body: unknown,
  options: { companyCountry: string; definitions: CustomFieldDefinition[]; current?: ContactValues },
): ContactValues {
  const input = objectWithOnly(body, CONTACT_FIELDS);
  const problems: FieldProblem[] = [];
  const base: ContactValues = options.current ?? {
    firstName: null,
    lastName: null,
    displayName: '',
    email: null,
    phone: null,
    whatsapp: null,
    language: 'en',
    city: null,
    country: options.companyCountry,
    companyName: null,
    source: 'manual',
    ownerId: null,
    tags: [],
    brandIds: [],
    custom: {},
  };
  const out: ContactValues = { ...base, tags: [...base.tags], brandIds: [...base.brandIds], custom: { ...base.custom } };
  const has = (field: string) => Object.hasOwn(input, field);

  const text = (field: 'firstName' | 'lastName' | 'city' | 'companyName', max: number) => {
    if (!has(field)) return;
    const value = input[field];
    if (value === null || value === '') out[field] = null;
    else if (typeof value !== 'string') problems.push({ field, code: 'field_invalid' });
    else if (value.trim().length > max) problems.push({ field, code: 'field_too_long' });
    else out[field] = value.trim() || null;
  };
  text('firstName', 100);
  text('lastName', 100);
  text('city', 100);
  text('companyName', 200);

  if (has('displayName')) {
    const value = input.displayName;
    if (value !== null && typeof value !== 'string') problems.push({ field: 'displayName', code: 'field_invalid' });
    else if (typeof value === 'string' && value.trim().length > 200) problems.push({ field: 'displayName', code: 'field_too_long' });
    else out.displayName = typeof value === 'string' ? value.trim() : '';
  }
  if (has('country')) {
    const value = input.country;
    if (value === null || value === '') out.country = null;
    else if (typeof value !== 'string' || !/^[A-Za-z]{2}$/.test(value)) problems.push({ field: 'country', code: 'invalid_choice' });
    else out.country = value.toUpperCase();
  }
  if (has('email')) {
    const value = input.email;
    if (value === null || value === '') out.email = null;
    else if (typeof value !== 'string') problems.push({ field: 'email', code: 'invalid_email' });
    else {
      const email = normaliseEmail(value);
      if (!email) problems.push({ field: 'email', code: 'invalid_email' });
      else out.email = email;
    }
  }
  // Phones: the contact's own country first, else the company's.
  const region = out.country ?? options.companyCountry;
  for (const field of ['phone', 'whatsapp'] as const) {
    if (!has(field)) continue;
    const value = input[field];
    if (value === null || value === '') out[field] = null;
    else if (typeof value !== 'string' || value.length > 40) problems.push({ field, code: 'phone_invalid' });
    else {
      const number = toE164(value, region);
      if (!number) problems.push({ field, code: 'phone_invalid' });
      else out[field] = number;
    }
  }
  if (has('language')) {
    if (!(CONTACT_LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: 'invalid_choice' });
    else out.language = input.language as ContactLanguage;
  }
  if (has('source')) {
    const value = input.source;
    if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(value)) problems.push({ field: 'source', code: 'invalid_choice' });
    else out.source = value;
  }
  if (has('ownerId')) {
    const value = input.ownerId;
    if (value === null || value === '') out.ownerId = null;
    else if (!isUuid(value)) problems.push({ field: 'ownerId', code: 'invalid_choice' });
    else out.ownerId = value.toLowerCase();
  }
  if (has('tags')) {
    const value = input.tags;
    if (!Array.isArray(value) || value.length > 50 || value.some((tag) => typeof tag !== 'string' || !tag.trim() || tag.trim().length > 50)) {
      problems.push({ field: 'tags', code: 'field_invalid' });
    } else out.tags = [...new Set((value as string[]).map((tag) => tag.trim().toLowerCase()))];
  }
  if (has('brandIds')) {
    const value = input.brandIds;
    if (!Array.isArray(value) || value.length > 50 || !value.every(isUuid)) problems.push({ field: 'brandIds', code: 'invalid_choice' });
    else out.brandIds = [...new Set((value as string[]).map((id) => id.toLowerCase()))];
  }
  if (has('custom')) {
    const value = input.custom;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) problems.push({ field: 'custom', code: 'field_invalid' });
    else {
      for (const [key, raw] of Object.entries(value)) {
        const definition = options.definitions.find((item) => item.key === key && item.status === 'active');
        const field = `custom.${key}`;
        if (!definition) {
          problems.push({ field, code: 'field_invalid' });
          continue;
        }
        if (raw === null || raw === '') {
          delete out.custom[key];
          continue;
        }
        const checked = customValue(definition, raw);
        if (checked === null) problems.push({ field, code: definition.type === 'select' ? 'invalid_choice' : 'field_invalid' });
        else out.custom[key] = checked;
      }
    }
  }
  for (const definition of options.definitions) {
    if (definition.status === 'active' && definition.required && out.custom[definition.key] === undefined && (has('custom') || !options.current)) {
      problems.push({ field: `custom.${definition.key}`, code: 'field_required' });
    }
  }

  if (!out.displayName) out.displayName = [out.firstName, out.lastName].filter(Boolean).join(' ') || out.email || out.phone || out.whatsapp || '';
  if (!out.displayName && !problems.length) problems.push({ field: 'displayName', code: 'field_required' });
  if (!out.email && !out.phone && !out.whatsapp && !problems.some((item) => ['email', 'phone', 'whatsapp'].includes(item.field))) {
    problems.push({ field: 'email', code: 'field_required' });
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

/** A custom value in its stored form (text), or null when it does not fit the definition. */
export function customValue(definition: Pick<CustomFieldDefinition, 'type' | 'options'>, raw: unknown): string | null {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : raw;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  switch (definition.type) {
    case 'text':
      return text.length >= 1 && text.length <= 500 ? text : null;
    case 'number':
      // Kept as a decimal string: never a float.
      return /^-?\d{1,15}(\.\d{1,6})?$/.test(text) ? text : null;
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text) ? text : null;
    case 'select':
      return definition.options.includes(text) ? text : null;
  }
}

/** "+919812345678" → "+91******5678": enough to recognise in the audit log (WD-17). */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  return `${phone.slice(0, 3)}${'*'.repeat(Math.max(phone.length - 7, 2))}${phone.slice(-4)}`;
}
