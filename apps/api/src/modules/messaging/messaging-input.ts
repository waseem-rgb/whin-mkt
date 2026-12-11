// M07-09: checks the bodies of the Settings › Channels (WhatsApp / SMS) calls. One problem list,
// every field at once. Money (rates) is a decimal string, never a float.
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { isUuid, toE164 } from '../contacts/contact-input.js';
import { CATEGORIES, type Category } from '../country-packs/pack-types.js';
import type { GuardTemplate } from '../compliance/compliance-guard.service.js';
import { adapterFor } from './providers/registry.js';
import { isProviderFor, MESSAGING_CHANNELS, type MessagingChannel, type MessagingProvider, type ProviderMode, type ProviderRole, type ProviderSecrets, type ProviderSettings, ROLES } from './providers/types.js';

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function parseChannel(value: string): MessagingChannel {
  if (!(MESSAGING_CHANNELS as readonly string[]).includes(value)) throw ApiError.notFound();
  return value as MessagingChannel;
}

export function parseRole(value: string): ProviderRole {
  if (!(ROLES as readonly string[]).includes(value)) throw ApiError.notFound();
  return value as ProviderRole;
}

// ---------------------------------------------------------------- the sender

/** M07-05 / M07-06: an SMS sender name (India: a DLT header) and the messages it may carry. */
export const HEADER_TYPES = ['promotional', 'transactional', 'service'] as const;
export type HeaderType = (typeof HEADER_TYPES)[number];
/** M20-03: a sender ID's registration (UAE: with the TRA through the provider; practice: the mock register). */
export const REGISTRATION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type SenderRegistration = { status: (typeof REGISTRATION_STATUSES)[number]; changedAt: string; reason?: string | null; source: 'practice' | 'manual' };
export type SmsHeader = { name: string; type: HeaderType; dltHeaderId?: string; registration?: SenderRegistration };
/** M07-06 (UAE): the locally licensed company promotional SMS go out for, and its (mock) check. */
export type LocalEntity = { entityName: string; tradeLicence: string; status: 'not_verified' | 'verified' | 'failed'; checkedAt?: string };
export type SmsSender = { senderId?: string; dltEntityId?: string; dltHeaderId?: string; headers?: SmsHeader[]; localEntity?: LocalEntity };
export type WhatsAppSender = { displayNumber?: string };
export type ChannelSender = SmsSender & WhatsAppSender;

/** UAE promotional sender names: "AD-" and at most 11 characters in all (the pack's rule). */
export const UAE_PROMO_PREFIX = 'AD-';
export const UAE_SENDER_MAX = 11;

/**
 * The sender of a channel. `country` is the company's: India set-ups take DLT ids (entity, headers
 * with their DLT header id and type); UAE set-ups take sender names (promotional ones "AD-…", at
 * most 11 characters) and the local entity (name + trade licence), and never DLT fields.
 */
export function parseSender(channel: MessagingChannel, body: unknown, country: string): ChannelSender {
  const input = asObject(body);
  const problems: FieldProblem[] = [];
  const out: ChannelSender = {};
  const india = country === 'IN';
  const uae = country === 'AE';
  const allowed = channel === 'sms' ? ['senderId', 'headers', ...(uae ? ['localEntity'] : ['dltEntityId', 'dltHeaderId'])] : ['displayNumber'];
  for (const key of Object.keys(input)) {
    const value = input[key];
    if (!allowed.includes(key) && value !== undefined && value !== null && value !== '') problems.push({ field: key, code: 'field_invalid' });
  }
  const text = (key: 'senderId' | 'dltEntityId' | 'dltHeaderId', pattern: RegExp) => {
    const value = input[key];
    if (value === undefined || value === null || value === '' || !allowed.includes(key)) return;
    if (typeof value !== 'string' || !pattern.test(value.trim())) problems.push({ field: key, code: 'field_invalid' });
    else out[key] = value.trim();
  };
  if (channel === 'sms') {
    // Alphanumeric sender name (≤ 11, e.g. AD-DESERT, LOTUSH) or a number. The AD- prefix and
    // length rules are the country pack's, checked by the Compliance guard on every send too.
    text('senderId', /^([A-Za-z0-9-]{2,15}|\+?[0-9]{3,15})$/);
    text('dltEntityId', /^[0-9]{10,25}$/);
    text('dltHeaderId', /^[A-Za-z0-9-]{1,30}$/);
    if (uae && out.senderId?.toUpperCase().startsWith(UAE_PROMO_PREFIX) && out.senderId.length > UAE_SENDER_MAX) problems.push({ field: 'senderId', code: 'sms_sender_too_long' });
    if (input.headers !== undefined && input.headers !== null) {
      if (!Array.isArray(input.headers) || input.headers.length > 20) problems.push({ field: 'headers', code: 'field_invalid' });
      else {
        const headers: SmsHeader[] = [];
        const seen = new Set<string>();
        input.headers.forEach((item, index) => {
          const row = asObject(item);
          const at = `headers[${index}]`;
          const name = typeof row.name === 'string' ? row.name.trim() : '';
          const type = row.type as HeaderType;
          const dltHeaderId = typeof row.dltHeaderId === 'string' ? row.dltHeaderId.trim() : '';
          if (!/^[A-Za-z0-9-]{2,15}$/.test(name)) problems.push({ field: `${at}.name`, code: name ? 'field_invalid' : 'field_required' });
          if (!(HEADER_TYPES as readonly unknown[]).includes(type)) problems.push({ field: `${at}.type`, code: row.type === undefined ? 'field_required' : 'invalid_choice' });
          if (uae) {
            if (type === 'promotional' && !name.toUpperCase().startsWith(UAE_PROMO_PREFIX)) problems.push({ field: `${at}.name`, code: 'sms_sender_ad_prefix' });
            if (name.length > UAE_SENDER_MAX) problems.push({ field: `${at}.name`, code: 'sms_sender_too_long' });
            if (row.dltHeaderId !== undefined && row.dltHeaderId !== null && row.dltHeaderId !== '') problems.push({ field: `${at}.dltHeaderId`, code: 'field_invalid' });
          } else if (name.length > UAE_SENDER_MAX) problems.push({ field: `${at}.name`, code: 'sms_sender_too_long' });
          if (india && !/^[A-Za-z0-9-]{1,30}$/.test(dltHeaderId)) problems.push({ field: `${at}.dltHeaderId`, code: dltHeaderId ? 'field_invalid' : 'field_required' });
          if (seen.has(name.toUpperCase())) problems.push({ field: `${at}.name`, code: 'sms_sender_duplicate' });
          seen.add(name.toUpperCase());
          headers.push({ name, type, ...(dltHeaderId && !uae ? { dltHeaderId } : {}) });
        });
        if (headers.length) out.headers = headers;
      }
    }
    if (uae && input.localEntity !== undefined && input.localEntity !== null) {
      const raw = asObject(input.localEntity);
      const entityName = typeof raw.entityName === 'string' ? raw.entityName.replace(/\s+/g, ' ').trim() : '';
      const tradeLicence = typeof raw.tradeLicence === 'string' ? raw.tradeLicence.trim().toUpperCase() : '';
      if (entityName || tradeLicence) {
        if (entityName.length < 2 || entityName.length > 120 || /[<>]/.test(entityName)) problems.push({ field: 'localEntity.entityName', code: entityName ? 'field_invalid' : 'field_required' });
        if (!/^[A-Z0-9][A-Z0-9/-]{3,29}$/.test(tradeLicence)) problems.push({ field: 'localEntity.tradeLicence', code: tradeLicence ? 'field_invalid' : 'field_required' });
        // The check's answer is never the caller's: a saved entity starts "not verified".
        out.localEntity = { entityName, tradeLicence, status: 'not_verified' };
      }
    }
  } else if (input.displayNumber !== undefined && input.displayNumber !== null && input.displayNumber !== '') {
    const phone = typeof input.displayNumber === 'string' ? toE164(input.displayNumber, country) : null;
    if (!phone) problems.push({ field: 'displayNumber', code: 'phone_invalid' });
    else out.displayNumber = phone;
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

/** The header that carries a category: promotional → promotional; transactional → transactional; the rest → service. */
export function headerTypeFor(category: string): HeaderType {
  if (category === 'promotional') return 'promotional';
  if (category === 'transactional') return 'transactional';
  return 'service';
}

// ---------------------------------------------------------------- a provider set-up

export type ProviderInput = {
  provider: MessagingProvider;
  mode: ProviderMode;
  settings: ProviderSettings;
  /** undefined: keep the saved secrets; an object: replace them. */
  secrets: ProviderSecrets | undefined;
};

const SECRET_KEYS: (keyof ProviderSecrets)[] = ['accessToken', 'appSecret', 'verifyToken', 'authToken', 'apiKey', 'authKey'];

export function parseProvider(channel: MessagingChannel, body: unknown): ProviderInput {
  const input = asObject(body);
  const problems: FieldProblem[] = [];
  const provider = input.provider;
  if (provider === undefined) problems.push({ field: 'provider', code: 'field_required' });
  else if (!isProviderFor(channel, provider)) problems.push({ field: 'provider', code: 'invalid_choice' });
  const mode = input.mode ?? 'mock';
  if (mode !== 'mock' && mode !== 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
  else if (provider === 'mock' && mode !== 'mock') problems.push({ field: 'mode', code: 'invalid_choice' });

  const raw = asObject(input.settings);
  const settings: ProviderSettings = {};
  const text = (key: 'phoneNumberId' | 'wabaId' | 'apiVersion' | 'accountSid' | 'messagingServiceSid' | 'appName' | 'appId' | 'sourceNumber' | 'integratedNumber', pattern: RegExp) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return;
    if (typeof value !== 'string' || !pattern.test(value.trim())) problems.push({ field: `settings.${key}`, code: 'field_invalid' });
    else settings[key] = value.trim();
  };
  if (provider === 'meta_cloud') {
    text('phoneNumberId', /^[0-9]{5,30}$/);
    text('wabaId', /^[0-9]{5,30}$/);
    text('apiVersion', /^v[0-9]{1,2}\.[0-9]$/);
  }
  if (provider === 'twilio') {
    text('accountSid', /^AC[0-9a-fA-F]{32}$/);
    text('messagingServiceSid', /^MG[0-9a-fA-F]{32}$/);
  }
  // M20-02 / M20-03: Gupshup (app name and id, the app's WhatsApp number) and MSG91 (the integrated number).
  if (provider === 'gupshup') {
    text('appName', /^[A-Za-z0-9_.-]{2,60}$/);
    text('appId', /^[A-Za-z0-9-]{2,60}$/);
    text('sourceNumber', /^\+?[1-9][0-9]{6,14}$/);
  }
  if (provider === 'msg91') text('integratedNumber', /^\+?[1-9][0-9]{6,14}$/);
  if (provider === 'mock' && raw.simulateFailure !== undefined) {
    if (typeof raw.simulateFailure !== 'boolean') problems.push({ field: 'settings.simulateFailure', code: 'field_invalid' });
    else if (raw.simulateFailure) settings.simulateFailure = true;
  }

  let secrets: ProviderSecrets | undefined;
  if (input.secrets !== undefined && input.secrets !== null) {
    if (typeof input.secrets !== 'object' || Array.isArray(input.secrets)) problems.push({ field: 'secrets', code: 'field_invalid' });
    else {
      secrets = {};
      for (const [key, value] of Object.entries(input.secrets as Record<string, unknown>)) {
        if (!(SECRET_KEYS as string[]).includes(key)) problems.push({ field: `secrets.${key}`, code: 'invalid_choice' });
        else if (value === '' || value === null) continue;
        else if (typeof value !== 'string' || value.length > 500 || /\s/.test(value.trim()) || value.trim().length < 4) problems.push({ field: `secrets.${key}`, code: 'field_invalid' });
        else secrets[key as keyof ProviderSecrets] = value.trim();
      }
    }
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  const kind = provider as MessagingProvider;
  if (mode === 'live') {
    const missing = adapterFor(channel, kind).requiredSettings.filter((key) => settings[key] === undefined);
    if (missing.length) throw ApiError.invalidFields(missing.map((key) => ({ field: `settings.${key}`, code: 'field_required' as const })));
  }
  return { provider: kind, mode: mode as ProviderMode, settings, secrets };
}

// ---------------------------------------------------------------- rates

export type RateInput = { country: string; category: Category; price: string; currency: string };
const PRICE = /^[0-9]{1,8}(\.[0-9]{1,4})?$/;

/** { rates: [{ country, category, price: "0.2500", currency }] } — price as a decimal string. */
export function parseRates(body: unknown): RateInput[] {
  const list = asObject(body).rates;
  if (!Array.isArray(list)) throw ApiError.invalidFields([{ field: 'rates', code: 'field_required' }]);
  if (list.length > 100) throw ApiError.invalidFields([{ field: 'rates', code: 'field_invalid' }]);
  const problems: FieldProblem[] = [];
  const out: RateInput[] = [];
  const seen = new Set<string>();
  list.forEach((item, index) => {
    const row = asObject(item);
    const at = `rates[${index}]`;
    const country = typeof row.country === 'string' ? row.country.trim().toUpperCase() : '';
    const category = row.category;
    const price = typeof row.price === 'string' ? row.price.trim() : null;
    const currency = typeof row.currency === 'string' ? row.currency.trim().toUpperCase() : '';
    if (!/^[A-Z]{2}$/.test(country)) problems.push({ field: `${at}.country`, code: 'field_invalid' });
    if (!(CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: `${at}.category`, code: 'invalid_choice' });
    // A number is refused: money travels as a decimal string (no floating-point rounding).
    if (price === null || !PRICE.test(price)) problems.push({ field: `${at}.price`, code: 'field_invalid' });
    if (!/^[A-Z]{3}$/.test(currency)) problems.push({ field: `${at}.currency`, code: 'field_invalid' });
    const key = `${country}:${String(category)}`;
    if (seen.has(key)) problems.push({ field: `${at}.category`, code: 'messaging_rate_duplicate' });
    seen.add(key);
    if (price !== null) out.push({ country, category: category as Category, price, currency });
  });
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

// ---------------------------------------------------------------- a test send

export type TestSendInput = {
  contactId: string | null;
  phone: string | null;
  category: Category;
  text: string | null;
  language: string | null;
  /** SMS (India): the DLT template id of this message. */
  dltTemplateId: string | null;
  /** The template the message uses, as the caller knows it until M07-02 stores templates. */
  template: (GuardTemplate & { name?: string; parameters: string[] }) | null;
  campaignId: string | null;
};

export function parseTestSend(channel: MessagingChannel, body: unknown, defaultCountry: string): TestSendInput {
  const input = asObject(body);
  const problems: FieldProblem[] = [];
  let contactId: string | null = null;
  let phone: string | null = null;
  if (typeof input.contactId === 'string' && input.contactId) {
    if (!isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_invalid' });
    else contactId = input.contactId;
  } else if (typeof input.phone === 'string' && input.phone) {
    phone = toE164(input.phone, defaultCountry);
    if (!phone) problems.push({ field: 'phone', code: 'phone_invalid' });
  } else problems.push({ field: 'phone', code: 'field_required' });
  const category = input.category as Category;
  if (!(CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: 'category', code: input.category === undefined ? 'field_required' : 'invalid_choice' });
  const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : null;
  if (text && text.length > 1600) problems.push({ field: 'text', code: 'field_invalid' });
  const language = typeof input.language === 'string' && /^[a-z]{2}$/.test(input.language) ? input.language : null;
  const dltTemplateId = typeof input.dltTemplateId === 'string' && input.dltTemplateId.trim() ? input.dltTemplateId.trim() : null;
  if (dltTemplateId && !/^[0-9]{10,25}$/.test(dltTemplateId)) problems.push({ field: 'dltTemplateId', code: 'field_invalid' });
  let template: TestSendInput['template'] = null;
  if (input.template !== undefined && input.template !== null) {
    const raw = asObject(input.template);
    const status = raw.status ?? 'approved';
    if (!['approved', 'pending', 'rejected', 'draft', 'paused'].includes(String(status))) problems.push({ field: 'template.status', code: 'invalid_choice' });
    const name = typeof raw.name === 'string' && /^[a-z0-9_]{1,512}$/.test(raw.name) ? raw.name : undefined;
    if (raw.name !== undefined && !name) problems.push({ field: 'template.name', code: 'field_invalid' });
    const whatsappCategory = raw.whatsappCategory as Category | undefined;
    if (whatsappCategory !== undefined && !(CATEGORIES as readonly unknown[]).includes(whatsappCategory)) problems.push({ field: 'template.whatsappCategory', code: 'invalid_choice' });
    const parameters = Array.isArray(raw.parameters) ? raw.parameters.filter((item): item is string => typeof item === 'string').map((item) => item.slice(0, 200)).slice(0, 20) : [];
    template = {
      status: status as GuardTemplate['status'],
      ...(name ? { id: name, name } : {}),
      ...(typeof raw.dltTemplateId === 'string' && /^[0-9]{10,25}$/.test(raw.dltTemplateId) ? { dltTemplateId: raw.dltTemplateId } : {}),
      ...(whatsappCategory ? { whatsappCategory } : {}),
      ...(typeof raw.language === 'string' && /^[a-z]{2}(_[A-Z]{2})?$/.test(raw.language) ? { language: raw.language } : {}),
      ...(typeof raw.hasOptOutButton === 'boolean' ? { hasOptOutButton: raw.hasOptOutButton } : {}),
      parameters,
    };
  }
  if (channel === 'sms' && !text) problems.push({ field: 'text', code: 'field_required' });
  if (channel === 'whatsapp' && !text && !template?.name) problems.push({ field: 'template.name', code: 'field_required' });
  // MF-4: a free-form WhatsApp test is not a reply in a conversation: it may not choose "service"
  // (no consent, no window). It goes as the category picked, so consent, the window and the
  // template rule apply (and the 24-hour window is checked in the send path).
  if (channel === 'whatsapp' && !template?.name && category === 'service') problems.push({ field: 'category', code: 'invalid_choice' });
  let campaignId: string | null = null;
  if (typeof input.campaignId === 'string' && input.campaignId) {
    if (!isUuid(input.campaignId)) problems.push({ field: 'campaignId', code: 'field_invalid' });
    else campaignId = input.campaignId;
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return { contactId, phone, category, text, language, dltTemplateId, template, campaignId };
}
