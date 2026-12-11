// M08-01: what a form is made of, checked on every save and before publishing, and how an answer
// is checked against the published version. Pure functions (no database), unit-tested.
//
// A form has fields (text, email, phone, number, select, multi-select, checkbox, text area, date,
// hidden), labels per language (EN / AR / HI), validation rules (required, length, pattern,
// number range), one consent box per purpose (the words come from the country pack), a thank-you
// message or an https redirect, and its spam settings. UTM tags, the page and the referrer are
// always captured (not fields).
import { isSafePattern } from './safe-pattern.js';
import type { FieldProblem } from '../../errors/api-error.js';
import { CONTACT_LANGUAGES, type ContactLanguage, normaliseEmail, toE164 } from '../contacts/contact-input.js';

export const FIELD_TYPES = ['text', 'email', 'phone', 'number', 'select', 'multi_select', 'checkbox', 'textarea', 'date', 'hidden'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
/** Contact fields an answer can fill (only when the contact is new: WD-63). */
export const FIELD_MAPS = ['first_name', 'last_name', 'name', 'email', 'phone', 'whatsapp', 'company_name', 'city'] as const;
export type FieldMap = (typeof FIELD_MAPS)[number];
/** Purposes a form may ask consent for (one box each). */
export const FORM_CONSENT_PURPOSES = ['email', 'whatsapp', 'sms', 'calls'] as const;
export type FormConsentPurpose = (typeof FORM_CONSENT_PURPOSES)[number];
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
export const CHALLENGES = ['none', 'proof_of_work'] as const;
export const CAPTCHAS = ['none', 'hcaptcha', 'turnstile'] as const;
export const MAX_FIELDS = 30;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const RESERVED_KEYS = new Set(['website', ...UTM_KEYS, 'page', 'referrer', 'gclid', 'fbclid', 'li_fat_id', 'ttclid']);

export type LocalText = Partial<Record<ContactLanguage, string>>;
export type FormField = {
  key: string;
  type: FieldType;
  label: LocalText;
  help?: LocalText;
  required: boolean;
  maps?: FieldMap | null;
  options?: { value: string; label: LocalText }[];
  minLength?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
  min?: number | null;
  max?: number | null;
  /** Phone: the country the number is read in when typed without +code (else the company's). */
  defaultCountry?: string | null;
  /** Hidden: the fixed value sent with every answer. */
  value?: string | null;
};
export type ThankYou = { kind: 'message'; message: LocalText } | { kind: 'redirect'; url: string };
export type FormDefinition = {
  languages: ContactLanguage[];
  defaultLanguage: ContactLanguage;
  title: LocalText;
  intro: LocalText;
  submitLabel: LocalText;
  fields: FormField[];
  consents: FormConsentPurpose[];
  thankYou: ThankYou;
  spam: { minSeconds: number; challenge: (typeof CHALLENGES)[number]; captcha: (typeof CAPTCHAS)[number] };
  /** Consent counts only after the emailed link is confirmed (WD-63). */
  doubleOptIn: boolean;
};

export type Answer = string | string[] | boolean;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const MAX_TEXT = 500;

function localText(value: unknown, path: string, problems: FieldProblem[], max = MAX_TEXT): LocalText {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) {
    problems.push({ field: path, code: 'field_invalid' });
    return {};
  }
  const out: LocalText = {};
  for (const [language, text] of Object.entries(value)) {
    if (!(CONTACT_LANGUAGES as readonly string[]).includes(language)) {
      problems.push({ field: `${path}.${language}`, code: 'field_invalid' });
      continue;
    }
    if (text === null || text === undefined || text === '') continue;
    if (typeof text !== 'string') problems.push({ field: `${path}.${language}`, code: 'field_invalid' });
    else if (text.length > max) problems.push({ field: `${path}.${language}`, code: 'field_too_long' });
    else if (text.trim()) out[language as ContactLanguage] = text.trim();
  }
  return out;
}

const optionalInt = (value: unknown, min: number, max: number): number | null | 'bad' => {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : 'bad';
};
const optionalNumber = (value: unknown): number | null | 'bad' => {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e12 ? value : 'bad';
};

/** A redirect after the answer: https only, no user:password, at most 1,000 characters. */
export function isSafeRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !!url.hostname;
  } catch {
    return false;
  }
}

/** A clean definition (what is saved as the draft), or the problems. Saving a draft allows gaps; publishing does not. */
export function readDefinition(raw: unknown): { definition: FormDefinition; problems: FieldProblem[] } {
  const problems: FieldProblem[] = [];
  const input = isObject(raw) ? raw : {};
  if (!isObject(raw)) problems.push({ field: 'definition', code: 'field_invalid' });
  const languages = Array.isArray(input.languages) ? [...new Set(input.languages.filter((l): l is ContactLanguage => (CONTACT_LANGUAGES as readonly unknown[]).includes(l)))] : [];
  if (!languages.length || (Array.isArray(input.languages) && languages.length !== input.languages.length)) problems.push({ field: 'definition.languages', code: 'invalid_choice' });
  const defaultLanguage = (languages as unknown[]).includes(input.defaultLanguage) ? (input.defaultLanguage as ContactLanguage) : (languages[0] ?? 'en');
  const fields: FormField[] = [];
  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  if (!Array.isArray(input.fields)) problems.push({ field: 'definition.fields', code: 'field_invalid' });
  if (rawFields.length > MAX_FIELDS) problems.push({ field: 'definition.fields', code: 'form_too_many_fields' });
  const keys = new Set<string>();
  const maps = new Set<string>();
  rawFields.slice(0, MAX_FIELDS).forEach((item, index) => {
    const at = `definition.fields.${index}`;
    if (!isObject(item)) {
      problems.push({ field: at, code: 'field_invalid' });
      return;
    }
    const type = (FIELD_TYPES as readonly unknown[]).includes(item.type) ? (item.type as FieldType) : null;
    if (!type) problems.push({ field: `${at}.type`, code: 'invalid_choice' });
    const key = typeof item.key === 'string' ? item.key : '';
    if (!KEY.test(key) || RESERVED_KEYS.has(key)) problems.push({ field: `${at}.key`, code: 'field_invalid' });
    else if (keys.has(key)) problems.push({ field: `${at}.key`, code: 'form_field_key_taken' });
    keys.add(key);
    const field: FormField = { key, type: type ?? 'text', label: localText(item.label, `${at}.label`, problems, 200), required: item.required === true };
    const help = localText(item.help, `${at}.help`, problems);
    if (Object.keys(help).length) field.help = help;
    if (item.maps !== undefined && item.maps !== null && item.maps !== '') {
      if (!(FIELD_MAPS as readonly unknown[]).includes(item.maps)) problems.push({ field: `${at}.maps`, code: 'invalid_choice' });
      else if (maps.has(item.maps as string)) problems.push({ field: `${at}.maps`, code: 'form_field_map_taken' });
      else {
        const wanted = item.maps as FieldMap;
        const fits = wanted === 'email' ? type === 'email' : wanted === 'phone' || wanted === 'whatsapp' ? type === 'phone' : type === 'text';
        if (!fits) problems.push({ field: `${at}.maps`, code: 'invalid_choice' });
        else {
          maps.add(wanted);
          field.maps = wanted;
        }
      }
    }
    if (type === 'select' || type === 'multi_select') {
      const options = Array.isArray(item.options) ? item.options : [];
      if (!options.length || options.length > 50) problems.push({ field: `${at}.options`, code: 'field_invalid' });
      const values = new Set<string>();
      field.options = [];
      options.slice(0, 50).forEach((option, o) => {
        const value = isObject(option) && typeof option.value === 'string' ? option.value.trim() : '';
        if (!value || value.length > 100 || values.has(value)) problems.push({ field: `${at}.options.${o}.value`, code: 'field_invalid' });
        values.add(value);
        field.options!.push({ value, label: localText(isObject(option) ? option.label : undefined, `${at}.options.${o}.label`, problems, 200) });
      });
    }
    if (type === 'text' || type === 'textarea') {
      const ceiling = type === 'text' ? 200 : 2000;
      const minLength = optionalInt(item.minLength, 0, ceiling);
      const maxLength = optionalInt(item.maxLength, 1, ceiling);
      if (minLength === 'bad') problems.push({ field: `${at}.minLength`, code: 'field_invalid' });
      else if (minLength !== null) field.minLength = minLength;
      if (maxLength === 'bad') problems.push({ field: `${at}.maxLength`, code: 'field_invalid' });
      else if (maxLength !== null) field.maxLength = maxLength;
      if (typeof field.minLength === 'number' && typeof field.maxLength === 'number' && field.minLength > field.maxLength) problems.push({ field: `${at}.minLength`, code: 'field_invalid' });
      if (item.pattern !== undefined && item.pattern !== null && item.pattern !== '') {
        if (typeof item.pattern !== 'string' || !isSafePattern(item.pattern)) problems.push({ field: `${at}.pattern`, code: 'form_pattern_invalid' });
        else field.pattern = item.pattern;
      }
    }
    if (type === 'number') {
      const min = optionalNumber(item.min);
      const max = optionalNumber(item.max);
      if (min === 'bad') problems.push({ field: `${at}.min`, code: 'field_invalid' });
      else if (min !== null) field.min = min;
      if (max === 'bad') problems.push({ field: `${at}.max`, code: 'field_invalid' });
      else if (max !== null) field.max = max;
      if (typeof field.min === 'number' && typeof field.max === 'number' && field.min > field.max) problems.push({ field: `${at}.min`, code: 'field_invalid' });
    }
    if (type === 'phone' && item.defaultCountry !== undefined && item.defaultCountry !== null && item.defaultCountry !== '') {
      if (typeof item.defaultCountry !== 'string' || !/^[A-Z]{2}$/.test(item.defaultCountry)) problems.push({ field: `${at}.defaultCountry`, code: 'invalid_choice' });
      else field.defaultCountry = item.defaultCountry;
    }
    if (type === 'hidden') {
      const value = typeof item.value === 'string' ? item.value.trim() : '';
      if (value.length > 200) problems.push({ field: `${at}.value`, code: 'field_too_long' });
      field.value = value;
      field.required = false;
    }
    fields.push(field);
  });
  const consents = Array.isArray(input.consents) ? [...new Set(input.consents.filter((p): p is FormConsentPurpose => (FORM_CONSENT_PURPOSES as readonly unknown[]).includes(p)))] : [];
  if (input.consents !== undefined && (!Array.isArray(input.consents) || consents.length !== input.consents.length)) problems.push({ field: 'definition.consents', code: 'invalid_choice' });
  let thankYou: ThankYou = { kind: 'message', message: {} };
  const rawThanks = isObject(input.thankYou) ? input.thankYou : { kind: 'message' };
  if (rawThanks.kind === 'redirect') {
    if (!isSafeRedirect(rawThanks.url)) problems.push({ field: 'definition.thankYou.url', code: 'form_redirect_not_https' });
    thankYou = { kind: 'redirect', url: typeof rawThanks.url === 'string' ? rawThanks.url.trim().slice(0, 1000) : '' };
  } else if (rawThanks.kind === 'message') thankYou = { kind: 'message', message: localText(rawThanks.message, 'definition.thankYou.message', problems, 1000) };
  else problems.push({ field: 'definition.thankYou.kind', code: 'invalid_choice' });
  const rawSpam = isObject(input.spam) ? input.spam : {};
  const minSeconds = optionalInt(rawSpam.minSeconds, 0, 60);
  if (minSeconds === 'bad') problems.push({ field: 'definition.spam.minSeconds', code: 'field_invalid' });
  const challenge = rawSpam.challenge === undefined ? 'none' : rawSpam.challenge;
  if (!(CHALLENGES as readonly unknown[]).includes(challenge)) problems.push({ field: 'definition.spam.challenge', code: 'invalid_choice' });
  const captcha = rawSpam.captcha === undefined ? 'none' : rawSpam.captcha;
  if (!(CAPTCHAS as readonly unknown[]).includes(captcha)) problems.push({ field: 'definition.spam.captcha', code: 'invalid_choice' });
  const definition: FormDefinition = {
    languages: languages.length ? languages : ['en'],
    defaultLanguage,
    title: localText(input.title, 'definition.title', problems, 200),
    intro: localText(input.intro, 'definition.intro', problems, 1000),
    submitLabel: localText(input.submitLabel, 'definition.submitLabel', problems, 60),
    fields,
    consents,
    thankYou,
    spam: {
      minSeconds: typeof minSeconds === 'number' ? minSeconds : 3,
      challenge: (CHALLENGES as readonly unknown[]).includes(challenge) ? (challenge as FormDefinition['spam']['challenge']) : 'none',
      captcha: (CAPTCHAS as readonly unknown[]).includes(captcha) ? (captcha as FormDefinition['spam']['captcha']) : 'none',
    },
    doubleOptIn: input.doubleOptIn !== false,
  };
  return { definition, problems };
}

/** What must hold before a version goes public (every text in every language, a way to reach the person, consent fields). */
export function publishProblems(definition: FormDefinition): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const missing = (text: LocalText | undefined, path: string) => {
    for (const language of definition.languages) if (!text?.[language]) problems.push({ field: `${path}.${language}`, code: 'form_text_missing' });
  };
  missing(definition.title, 'definition.title');
  missing(definition.submitLabel, 'definition.submitLabel');
  if (definition.thankYou.kind === 'message') missing(definition.thankYou.message, 'definition.thankYou.message');
  if (!definition.fields.length) problems.push({ field: 'definition.fields', code: 'form_no_fields' });
  definition.fields.forEach((field, index) => {
    if (field.type !== 'hidden') missing(field.label, `definition.fields.${index}.label`);
    field.options?.forEach((option, o) => missing(option.label, `definition.fields.${index}.options.${o}.label`));
  });
  const mapped = (map: FieldMap) => definition.fields.find((field) => field.maps === map);
  const email = mapped('email');
  const phone = mapped('phone') ?? mapped('whatsapp');
  if (!email && !phone) problems.push({ field: 'definition.fields', code: 'form_needs_contact_field' });
  if (definition.consents.includes('email') && !email) problems.push({ field: 'definition.consents', code: 'form_consent_needs_email' });
  if (definition.consents.some((purpose) => purpose !== 'email') && !phone) problems.push({ field: 'definition.consents', code: 'form_consent_needs_phone' });
  // Double opt-in: the confirmation goes to the email typed, so it must be there.
  if (definition.doubleOptIn && definition.consents.length && !email?.required) problems.push({ field: 'definition.doubleOptIn', code: 'form_double_opt_in_needs_email' });
  return problems;
}

export type CheckedAnswers = {
  answers: Record<string, Answer>;
  person: { firstName: string | null; lastName: string | null; name: string | null; email: string | null; phone: string | null; whatsapp: string | null; companyName: string | null; city: string | null };
  problems: FieldProblem[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d{1,12}(\.\d{1,4})?$/;

/** An answer checked against a published version. `companyCountry` reads phones typed without +code. */
export function checkAnswers(definition: FormDefinition, raw: unknown, companyCountry: string): CheckedAnswers {
  const input = isObject(raw) ? raw : {};
  const answers: Record<string, Answer> = {};
  const problems: FieldProblem[] = [];
  const person: CheckedAnswers['person'] = { firstName: null, lastName: null, name: null, email: null, phone: null, whatsapp: null, companyName: null, city: null };
  for (const field of definition.fields) {
    const at = `answers.${field.key}`;
    const value = input[field.key];
    if (field.type === 'hidden') {
      if (field.value) answers[field.key] = field.value;
      continue;
    }
    if (field.type === 'checkbox') {
      const ticked = value === true;
      if (field.required && !ticked) problems.push({ field: at, code: 'field_required' });
      answers[field.key] = ticked;
      continue;
    }
    if (field.type === 'multi_select') {
      const picked = Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
      if (value !== undefined && value !== null && (!Array.isArray(value) || picked.length !== value.length || picked.some((item) => !field.options?.some((option) => option.value === item)))) {
        problems.push({ field: at, code: 'invalid_choice' });
        continue;
      }
      if (field.required && !picked.length) problems.push({ field: at, code: 'field_required' });
      if (picked.length) answers[field.key] = picked;
      continue;
    }
    if (value !== undefined && value !== null && typeof value !== 'string') {
      problems.push({ field: at, code: 'field_invalid' });
      continue;
    }
    const text = (value ?? '').trim();
    if (!text) {
      if (field.required) problems.push({ field: at, code: 'field_required' });
      continue;
    }
    if (text.length > 2000) {
      problems.push({ field: at, code: 'field_too_long' });
      continue;
    }
    switch (field.type) {
      case 'email': {
        const email = normaliseEmail(text);
        if (!email) problems.push({ field: at, code: 'invalid_email' });
        else answers[field.key] = email;
        break;
      }
      case 'phone': {
        const phone = toE164(text, field.defaultCountry ?? companyCountry);
        if (!phone) problems.push({ field: at, code: 'phone_invalid' });
        else answers[field.key] = phone;
        break;
      }
      case 'number': {
        const number = Number(text);
        if (!NUMBER.test(text) || (typeof field.min === 'number' && number < field.min) || (typeof field.max === 'number' && number > field.max)) problems.push({ field: at, code: 'form_number_out_of_range' });
        else answers[field.key] = text;
        break;
      }
      case 'select':
        if (!field.options?.some((option) => option.value === text)) problems.push({ field: at, code: 'invalid_choice' });
        else answers[field.key] = text;
        break;
      case 'date': {
        const day = DATE.test(text) ? new Date(`${text}T00:00:00Z`) : null;
        if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== text) problems.push({ field: at, code: 'field_invalid' });
        else answers[field.key] = text;
        break;
      }
      default: {
        const ceiling = field.maxLength ?? (field.type === 'text' ? 200 : 2000);
        if (text.length > ceiling) problems.push({ field: at, code: 'field_too_long' });
        else if (field.minLength && text.length < field.minLength) problems.push({ field: at, code: 'form_too_short' });
        else if (field.pattern && !new RegExp(`^(?:${field.pattern})$`, 'u').test(text)) problems.push({ field: at, code: 'form_pattern_mismatch' });
        else answers[field.key] = text;
      }
    }
  }
  for (const field of definition.fields) {
    const value = answers[field.key];
    if (!field.maps || typeof value !== 'string') continue;
    const key = ({ first_name: 'firstName', last_name: 'lastName', name: 'name', email: 'email', phone: 'phone', whatsapp: 'whatsapp', company_name: 'companyName', city: 'city' } as const)[field.maps];
    person[key] = field.maps === 'first_name' || field.maps === 'last_name' ? value.slice(0, 100) : value.slice(0, 200);
  }
  return { answers, person, problems };
}

/** The text in a language: that language, else the form's default, else any. */
export function textIn(text: LocalText | undefined, language: ContactLanguage, fallback: ContactLanguage): string {
  return text?.[language] ?? text?.[fallback] ?? Object.values(text ?? {})[0] ?? '';
}

/** Clean UTM tags, the page and the referrer from the hosted page (anything else is dropped). */
export function readTracking(raw: unknown): { utm: Record<string, string>; page: string | null; referrer: string | null; via: string | null; clickIds: Record<string, string> } {
  const input = isObject(raw) ? raw : {};
  const utm: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) utm[key] = value.trim().slice(0, 200);
  }
  const url = (value: unknown) => (typeof value === 'string' && /^https?:\/\/[^\s<>"]{1,990}$/.test(value) ? value : null);
  // M08-02 / M08-03: the landing page (lp_<key>) or pop-up variant (pu_<id>_<a|b>) the form was shown on.
  const via = typeof input.via === 'string' && /^(lp_[A-Za-z0-9_-]{16,40}|pu_[0-9a-f-]{36}_[ab]|pr_[A-Za-z0-9_-]{32})$/.test(input.via) ? input.via : null;
  const page = url(input.page);
  // M13-03 (WD-178): ad click ids, passed on by the form page, else read from the page's address.
  let fromPage: URLSearchParams | null = null;
  try {
    fromPage = page ? new URL(page).searchParams : null;
  } catch {
    fromPage = null;
  }
  const clickIds = readClickIds((key) => (typeof input[key] === 'string' ? (input[key] as string) : (fromPage?.get(key) ?? null)));
  return { utm, page, referrer: url(input.referrer), via, clickIds };
}

/** M13-03: the ad click ids a form keeps (Google gclid, Meta fbclid, LinkedIn li_fat_id; M20-08 TikTok ttclid). */
export const CLICK_ID_KEYS = ['gclid', 'fbclid', 'li_fat_id', 'ttclid'] as const;

/** The click ids found by `get`, each only when it looks like one (letters, digits, - _ . ; 8–200 long). */
export function readClickIds(get: (key: (typeof CLICK_ID_KEYS)[number]) => string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CLICK_ID_KEYS) {
    const value = get(key)?.trim();
    if (value && /^[A-Za-z0-9._-]{8,200}$/.test(value)) out[key] = value;
  }
  return out;
}

/** What the lead asked for (need, budget, urgency, message) read from a form answer, so the lead shows it. */
export function leadDetailsFrom(definition: FormDefinition, answers: Record<string, Answer>, language: ContactLanguage): { need?: string; budget?: string; urgency?: string; message?: string } {
  const out: { need?: string; budget?: string; urgency?: string; message?: string } = {};
  const textOf = (field: FormField, value: Answer): string => {
    const label = (v: string) => {
      const option = field.options?.find((o) => o.value === v);
      return option ? (option.label[language] ?? option.label[definition.defaultLanguage] ?? Object.values(option.label)[0] ?? v) : v;
    };
    if (typeof value === 'boolean') return '';
    return (Array.isArray(value) ? value.map(label).join(', ') : label(value)).trim();
  };
  for (const field of definition.fields) {
    if (field.type === 'hidden' || field.maps || field.type === 'email' || field.type === 'phone') continue;
    const value = answers[field.key];
    if (value === undefined) continue;
    const text = textOf(field, value);
    if (!text) continue;
    const key = field.key;
    const slot = /budget|price|amount/.test(key) ? 'budget'
      : /urgen|timeline|when|date|time/.test(key) ? 'urgency'
      : /message|comment|question|note|detail/.test(key) || field.type === 'textarea' ? 'message'
      : /need|interest|product|service|requirement|looking|occasion|category/.test(key) ? 'need'
      : null;
    if (slot && !out[slot]) out[slot] = text.slice(0, slot === 'message' ? 1000 : 200);
  }
  return out;
}
