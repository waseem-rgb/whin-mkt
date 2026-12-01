// M00-07: checks the body of POST /v1/country-packs/check and turns it into a Send.
// Every problem is collected and answered at once as 400 validation_failed with field problems.
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { isObject, isValidTimeZone } from './data-checks.js';
import {
  CATEGORIES_BY_CHANNEL,
  CHANNELS,
  CATEGORIES,
  type Category,
  CONSENT_STATUSES,
  type LoadedPack,
  type Send,
} from './pack-types.js';
import { SENDER_TEXT_FIELDS } from './rules.js';

const MAX_TEXT = 5000;
const SENDER_FLAGS = ['hasUnsubscribeLink', 'hasOptOutButton'] as const;

/** The send and the pack for its recipient's country, or an ApiError listing every bad field. */
export function parseCheckRequest(body: unknown, packs: ReadonlyMap<string, LoadedPack>): { send: Send; pack: LoadedPack } {
  const problems: FieldProblem[] = [];
  const required = (field: string) => problems.push({ field, code: 'field_required' });
  const invalid = (field: string) => problems.push({ field, code: 'field_invalid' });

  const raw = isObject(body) ? body.send : undefined;
  if (!isObject(raw)) throw ApiError.invalidFields([{ field: 'send', code: 'field_required' }]);

  const text = (value: unknown, field: string, max = 200): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || value.length > max) {
      invalid(field);
      return undefined;
    }
    return value;
  };
  const flag = (value: unknown, field: string): boolean | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'boolean') {
      invalid(field);
      return undefined;
    }
    return value;
  };
  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], field: string): T | undefined => {
    if (value === undefined || value === null || value === '') {
      required(field);
      return undefined;
    }
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
      invalid(field);
      return undefined;
    }
    return value as T;
  };

  const channel = oneOf(raw.channel, CHANNELS, 'send.channel');
  let category = oneOf(raw.category, CATEGORIES, 'send.category');

  let scheduledAt: string | undefined;
  if (raw.scheduledAt !== undefined && raw.scheduledAt !== null) {
    const value = raw.scheduledAt;
    // Needs an explicit offset (Z or +04:00) so the time is never read in the server's zone.
    const ok = typeof value === 'string' && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value);
    if (!ok || Number.isNaN(new Date(value).getTime())) invalid('send.scheduledAt');
    else scheduledAt = value;
  }

  // Recipient: decides which country pack applies.
  let pack: LoadedPack | undefined;
  const recipient: Send['recipient'] = { country: '' };
  if (!isObject(raw.recipient)) required('send.recipient');
  else {
    const r = raw.recipient;
    const country = typeof r.country === 'string' ? r.country.toUpperCase() : undefined;
    if (!country) required('send.recipient.country');
    else if (!/^[A-Z]{2}$/.test(country)) invalid('send.recipient.country');
    else if (!packs.has(country)) problems.push({ field: 'send.recipient.country', code: 'country_pack_unknown' });
    else {
      recipient.country = country;
      pack = packs.get(country);
    }
    const timeZone = text(r.timeZone, 'send.recipient.timeZone', 64);
    if (timeZone !== undefined && !isValidTimeZone(timeZone)) invalid('send.recipient.timeZone');
    else if (timeZone) recipient.timeZone = timeZone;
    const dnd = flag(r.dndRegistered, 'send.recipient.dndRegistered');
    if (dnd !== undefined) recipient.dndRegistered = dnd;
    if (r.consents !== undefined && r.consents !== null) {
      if (!Array.isArray(r.consents) || r.consents.length > 50) invalid('send.recipient.consents');
      else {
        recipient.consents = [];
        r.consents.forEach((item: unknown, index: number) => {
          const at = `send.recipient.consents[${index}]`;
          if (!isObject(item)) return invalid(at);
          const purpose = text(item.purpose, `${at}.purpose`, 64);
          if (!purpose) required(`${at}.purpose`);
          const status = oneOf(item.status, CONSENT_STATUSES, `${at}.status`);
          if (purpose && status) recipient.consents!.push({ purpose, status });
        });
      }
    }
  }

  // Categories allowed for the channel: the pack's own list (India SMS: DLT categories) or the default.
  if (channel && category) {
    const packCategories = pack?.channels[channel]?.categories as Category[] | undefined;
    if (!(packCategories ?? CATEGORIES_BY_CHANNEL[channel]).includes(category)) {
      invalid('send.category');
      category = undefined;
    }
  }

  const sender: NonNullable<Send['sender']> = {};
  if (raw.sender !== undefined && raw.sender !== null) {
    if (!isObject(raw.sender)) invalid('send.sender');
    else {
      for (const field of SENDER_TEXT_FIELDS) {
        const value = text(raw.sender[field], `send.sender.${field}`);
        if (value !== undefined) sender[field] = field === 'whatsappTemplateLanguage' ? value.toLowerCase() : value;
      }
      for (const field of SENDER_FLAGS) {
        const value = flag(raw.sender[field], `send.sender.${field}`);
        if (value !== undefined) sender[field] = value;
      }
      if (raw.sender.whatsappTemplateCategory !== undefined && raw.sender.whatsappTemplateCategory !== null) {
        sender.whatsappTemplateCategory = oneOf(
          raw.sender.whatsappTemplateCategory,
          CATEGORIES_BY_CHANNEL.whatsapp as typeof CATEGORIES,
          'send.sender.whatsappTemplateCategory',
        );
      }
    }
  }

  const content: NonNullable<Send['content']> = {};
  if (raw.content !== undefined && raw.content !== null) {
    if (!isObject(raw.content)) invalid('send.content');
    else {
      const body = text(raw.content.text, 'send.content.text', MAX_TEXT);
      if (body !== undefined) content.text = body;
      const language = text(raw.content.language, 'send.content.language', 16);
      // Language tags are case-insensitive ("EN", "en-IN"); kept in lower case.
      if (language !== undefined && !/^[A-Za-z]{2}(-[A-Za-z0-9]+)*$/.test(language)) invalid('send.content.language');
      else if (language) content.language = language.toLowerCase();
    }
  }

  const company: Send['company'] = { country: '' };
  if (!isObject(raw.company)) required('send.company');
  else {
    const country = typeof raw.company.country === 'string' ? raw.company.country.toUpperCase() : undefined;
    if (!country) required('send.company.country');
    else if (!/^[A-Z]{2}$/.test(country)) invalid('send.company.country');
    else company.country = country;
    const jurisdiction = text(raw.company.jurisdiction, 'send.company.jurisdiction', 32);
    if (jurisdiction) {
      // Known jurisdictions come from the company country's pack, when there is one.
      const known = packs.get(company.country)?.jurisdictions.map((j) => j.code);
      if (known && !known.includes(jurisdiction)) invalid('send.company.jurisdiction');
      else company.jurisdiction = jurisdiction;
    }
    const local = flag(raw.company.hasLocalEntity, 'send.company.hasLocalEntity');
    if (local !== undefined) company.hasLocalEntity = local;
  }

  if (problems.length > 0 || !pack || !channel || !category) {
    throw ApiError.invalidFields(problems.length > 0 ? problems : [{ field: 'send', code: 'field_invalid' }]);
  }
  return {
    pack,
    send: { channel, category, ...(scheduledAt && { scheduledAt }), recipient, sender, content, company },
  };
}
