// M07-08: checks the body of POST /v1/compliance/check and /check-audience (one problem list).
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { isUuid, toE164 } from '../contacts/contact-input.js';
import { isObject } from '../country-packs/data-checks.js';
import { CATEGORIES, type Category, type Channel, CHANNELS, type Send } from '../country-packs/pack-types.js';
import { SENDER_TEXT_FIELDS } from '../country-packs/rules.js';
import type { GuardContext, GuardRecipient, GuardTemplate } from './compliance-guard.service.js';
import { TEMPLATE_CATEGORY_VALUES, type TemplateCategory } from './template-category.js';

export type GuardRequest = { context: GuardContext; recipient: GuardRecipient; brandId: string | null; segmentId: string | null };

const TEMPLATE_STATUSES = ['approved', 'pending', 'rejected', 'draft', 'paused'] as const;

export function parseGuardRequest(body: unknown, audience: boolean, defaultCountry: string): GuardRequest {
  const input = isObject(body) ? body : {};
  const problems: FieldProblem[] = [];
  const text = (value: unknown, field: string, max = 200): string | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.length > max) {
      problems.push({ field, code: 'field_invalid' });
      return undefined;
    }
    return value.trim();
  };
  const channel = input.channel as Channel;
  if (input.channel === undefined) problems.push({ field: 'channel', code: 'field_required' });
  else if (!(CHANNELS as readonly unknown[]).includes(channel)) problems.push({ field: 'channel', code: 'invalid_choice' });
  const category = input.category as Category;
  if (input.category === undefined) problems.push({ field: 'category', code: 'field_required' });
  else if (!(CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });

  let scheduledAt: string | undefined;
  if (input.scheduledAt !== undefined && input.scheduledAt !== null && input.scheduledAt !== '') {
    const value = input.scheduledAt;
    if (typeof value !== 'string' || !/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) || Number.isNaN(Date.parse(value))) problems.push({ field: 'scheduledAt', code: 'field_invalid' });
    else scheduledAt = new Date(value).toISOString();
  }

  const recipient: GuardRecipient = {};
  let segmentId: string | null = null;
  if (audience) {
    if (typeof input.segmentId !== 'string' || !isUuid(input.segmentId)) problems.push({ field: 'segmentId', code: input.segmentId === undefined ? 'field_required' : 'field_invalid' });
    else segmentId = input.segmentId;
  } else if (input.contactId !== undefined && input.contactId !== null && input.contactId !== '') {
    if (typeof input.contactId !== 'string' || !isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_invalid' });
    else recipient.contactId = input.contactId;
  } else if (input.phone !== undefined && input.phone !== null && input.phone !== '') {
    const phone = typeof input.phone === 'string' ? toE164(input.phone, defaultCountry) : null;
    if (!phone) problems.push({ field: 'phone', code: 'phone_invalid' });
    else recipient.phone = phone;
  } else if (typeof input.email === 'string' && input.email) {
    recipient.email = input.email.trim().toLowerCase();
  } else {
    problems.push({ field: 'contactId', code: 'field_required' });
  }
  let brandId: string | null = null;
  if (input.brandId !== undefined && input.brandId !== null && input.brandId !== '') {
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_invalid' });
    else brandId = input.brandId;
  }

  const sender: NonNullable<Send['sender']> = {};
  if (isObject(input.sender)) {
    for (const field of SENDER_TEXT_FIELDS) {
      const value = text(input.sender[field], `sender.${field}`);
      if (value !== undefined) sender[field] = value;
    }
    for (const flag of ['hasUnsubscribeLink', 'hasOptOutButton'] as const) {
      const value = input.sender[flag];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'boolean') problems.push({ field: `sender.${flag}`, code: 'field_invalid' });
      else sender[flag] = value;
    }
    const category = input.sender.whatsappTemplateCategory;
    if (category !== undefined && category !== null && category !== '') {
      if (!(CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: 'sender.whatsappTemplateCategory', code: 'invalid_choice' });
      else sender.whatsappTemplateCategory = category as Category;
    }
  } else if (input.sender !== undefined && input.sender !== null) problems.push({ field: 'sender', code: 'field_invalid' });

  let template: GuardTemplate | null = null;
  if (isObject(input.template)) {
    const status = input.template.status;
    if (!(TEMPLATE_STATUSES as readonly unknown[]).includes(status)) problems.push({ field: 'template.status', code: status === undefined ? 'field_required' : 'invalid_choice' });
    else {
      template = { status: status as GuardTemplate['status'] };
      const id = text(input.template.id, 'template.id', 120);
      if (id) template.id = id;
      const dlt = text(input.template.dltTemplateId, 'template.dltTemplateId', 40);
      if (dlt) template.dltTemplateId = dlt;
      const language = text(input.template.language, 'template.language', 10);
      if (language) template.language = language.toLowerCase();
      const wa = input.template.whatsappCategory;
      if (wa !== undefined && wa !== null && wa !== '') {
        if (!(CATEGORIES as readonly unknown[]).includes(wa)) problems.push({ field: 'template.whatsappCategory', code: 'invalid_choice' });
        else template.whatsappCategory = wa as Category;
      }
      const own = input.template.category;
      if (own !== undefined && own !== null && own !== '') {
        if (!(TEMPLATE_CATEGORY_VALUES as readonly unknown[]).includes(own)) problems.push({ field: 'template.category', code: 'invalid_choice' });
        else template.category = own as TemplateCategory;
      }
      if (input.template.hasOptOutButton !== undefined) {
        if (typeof input.template.hasOptOutButton !== 'boolean') problems.push({ field: 'template.hasOptOutButton', code: 'field_invalid' });
        else template.hasOptOutButton = input.template.hasOptOutButton;
      }
    }
  } else if (input.template !== undefined && input.template !== null) problems.push({ field: 'template', code: 'field_invalid' });

  const content: { text?: string; language?: string } = {};
  const messageText = text(input.text, 'text', 5000);
  if (messageText !== undefined) content.text = messageText;
  const language = text(input.language, 'language', 10);
  if (language !== undefined) content.language = language.toLowerCase();

  if (problems.length) throw ApiError.invalidFields(problems);
  return {
    context: { channel, category, stage: audience ? 'schedule' : 'check', ...(scheduledAt ? { scheduledAt } : {}), sender, template, content },
    recipient,
    brandId,
    segmentId,
  };
}
