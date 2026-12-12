// M05-03: the pure rules of a template — the fixed variable registry, the {{variable}} syntax (with
// a fallback: {{first_name|there}}), safe rendering (values are text: HTML is escaped, nothing in a
// template is ever run — no eval, no helpers, no conditionals), the channel's fields and limits
// (SMS segments GSM-7 / UCS-2, WhatsApp header/body/footer/buttons with Meta's numbered
// placeholders, email subject and preheader), and the difference between two versions.
// No database and no value imports: the seed script (plain Node) loads this file directly.
import type { FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import type { EmailDocument } from './email-blocks.js';

export const TEMPLATE_CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'landing_page'] as const;
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number];
export const TEMPLATE_LANGUAGES: readonly Language[] = ['en', 'ar', 'hi'];
export const TEMPLATE_CATEGORIES = ['promotional', 'transactional', 'service'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
/** M07-02: Meta's WhatsApp template categories, and the template's own category each one means (consent and opt-out rules follow it). */
export const WHATSAPP_CATEGORIES = ['marketing', 'utility', 'authentication'] as const;
export type WhatsAppCategory = (typeof WHATSAPP_CATEGORIES)[number];
export const WHATSAPP_CONTENT_CATEGORY: Record<WhatsAppCategory, TemplateCategory> = { marketing: 'promotional', utility: 'transactional', authentication: 'transactional' };
export const CONTENT_STATUSES = ['draft', 'awaiting_approval', 'approved', 'rejected'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

// ------------------------------------------------------------ the variable registry

/**
 * Every variable a template may use. Fixed and documented (docs/content/template-variables.md);
 * anything else is refused. Sample values are invented (never a real contact's data), one set per
 * language, for previews.
 */
export const VARIABLES = {
  first_name: { en: 'Sam', ar: 'سارة', hi: 'अनन्या' },
  last_name: { en: 'Taylor', ar: 'الحمادي', hi: 'शर्मा' },
  name: { en: 'Sam Taylor', ar: 'سارة الحمادي', hi: 'अनन्या शर्मा' },
  company: { en: 'Sample Traders', ar: 'شركة النموذج للتجارة', hi: 'नमूना ट्रेडर्स' },
  city: { en: 'Mumbai', ar: 'دبي', hi: 'पुणे' },
  brand_name: { en: '', ar: '', hi: '' },
  offer_code: { en: 'FEST20', ar: 'FEST20', hi: 'FEST20' },
  offer_end_date: { en: '15 December', ar: '15 ديسمبر', hi: '15 दिसंबर' },
  store_link: { en: 'https://example.com/shop', ar: 'https://example.com/shop', hi: 'https://example.com/shop' },
  unsubscribe_link: { en: 'https://example.com/u/sample', ar: 'https://example.com/u/sample', hi: 'https://example.com/u/sample' },
  preferences_link: { en: 'https://example.com/p/sample', ar: 'https://example.com/p/sample', hi: 'https://example.com/p/sample' },
} as const satisfies Record<string, Record<Language, string>>;
export type VariableName = keyof typeof VARIABLES;
export const VARIABLE_NAMES = Object.keys(VARIABLES) as VariableName[];

/** Own-property lookup only: "constructor", "__proto__" and friends are unknown like any other. */
export function isVariable(name: string): name is VariableName {
  return Object.prototype.hasOwnProperty.call(VARIABLES, name);
}

/**
 * M26: personal variables, filled per person at send time by the personalisation engine (email
 * only): {{block_<key>}}, {{offer_<slot>}}, {{discount_<slot>}}, {{live_<key>}} and {{reco_top}}.
 * They are not in the registry (each company names its own); a token carries the name as it is.
 */
export const PERSONAL_VARIABLE = /^(?:(?:block|offer|discount|live)_[a-z][a-z0-9_]{1,29}|reco_top)$/;
export function isPersonalVariable(name: string): boolean {
  // offer_code and offer_end_date are the registry's own (an offer slot cannot be named "code").
  return !isVariable(name) && PERSONAL_VARIABLE.test(name);
}

/** The sample contact of a language (brand_name: the brand's own name). */
export function sampleValues(language: Language, brandName: string): Record<VariableName, string> {
  const out = {} as Record<VariableName, string>;
  for (const name of VARIABLE_NAMES) out[name] = name === 'brand_name' ? brandName : VARIABLES[name][language];
  return out;
}

// ------------------------------------------------------------ parsing

// M26: a personal variable ({{block_hero}}) is carried here too, its name as written (isPersonalVariable).
export type Token = { kind: 'text'; text: string } | { kind: 'var'; name: VariableName; fallback: string | null; raw: string };
export type ParseProblem = { code: 'template_variable_unknown' | 'template_syntax_invalid'; detail: string };

const PLACEHOLDER = /^\s*([a-z][a-z0-9_]{0,39})\s*(?:\|([^{}|<>\n]{1,40}))?\s*$/;

/**
 * Splits a text into plain text and {{variable}} / {{variable|fallback}} tokens. Anything else
 * inside braces ({{#if}}, {{a.b}}, {{{x}}}, an unclosed {{) is a syntax problem; a well-formed
 * name that is not in the registry is "unknown".
 */
export function parseTemplate(text: string): { tokens: Token[]; problems: ParseProblem[] } {
  const tokens: Token[] = [];
  const problems: ParseProblem[] = [];
  let rest = text;
  let literal = '';
  while (rest.length) {
    const open = rest.indexOf('{{');
    const strayClose = rest.indexOf('}}');
    if (strayClose !== -1 && (open === -1 || strayClose < open)) {
      problems.push({ code: 'template_syntax_invalid', detail: '}}' });
      literal += rest.slice(0, strayClose + 2);
      rest = rest.slice(strayClose + 2);
      continue;
    }
    if (open === -1) {
      literal += rest;
      break;
    }
    literal += rest.slice(0, open);
    const close = rest.indexOf('}}', open + 2);
    if (close === -1) {
      problems.push({ code: 'template_syntax_invalid', detail: rest.slice(open, open + 20) });
      literal += rest.slice(open);
      break;
    }
    const inner = rest.slice(open + 2, close);
    const raw = rest.slice(open, close + 2);
    const match = PLACEHOLDER.exec(inner);
    if (!match || inner.includes('{')) {
      problems.push({ code: 'template_syntax_invalid', detail: raw.slice(0, 60) });
      literal += raw;
    } else if (!isVariable(match[1]!) && !isPersonalVariable(match[1]!)) {
      problems.push({ code: 'template_variable_unknown', detail: match[1]! });
      literal += raw;
    } else {
      if (literal) tokens.push({ kind: 'text', text: literal });
      literal = '';
      tokens.push({ kind: 'var', name: match[1] as VariableName, fallback: match[2]?.trim() || null, raw });
    }
    rest = rest.slice(close + 2);
  }
  if (literal) tokens.push({ kind: 'text', text: literal });
  return { tokens, problems };
}

/** The variables a text uses, in order of first use. */
export function variablesOf(text: string): VariableName[] {
  const seen: VariableName[] = [];
  for (const token of parseTemplate(text).tokens) if (token.kind === 'var' && !seen.includes(token.name)) seen.push(token.name);
  return seen;
}

// ------------------------------------------------------------ rendering

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"'`]/g, (char) => HTML_ESCAPES[char]!);
}

/**
 * The text with each variable replaced by its value (a missing or empty value: the fallback, else
 * nothing). Values are inserted as they are and never read again as template text, so a value
 * holding "{{offer_code}}" or "<script>" stays literal. html: every part (the template's own text
 * and the values) is escaped.
 */
export function renderText(text: string, values: Partial<Record<VariableName, string>>, options: { html?: boolean } = {}): string {
  const { tokens } = parseTemplate(text);
  return tokens
    .map((token) => {
      const value = token.kind === 'text' ? token.text : (Object.prototype.hasOwnProperty.call(values, token.name) && values[token.name]) || token.fallback || '';
      return options.html ? escapeHtml(value) : value;
    })
    .join('');
}

// ------------------------------------------------------------ SMS segments

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';

export type SmsInfo = { encoding: 'gsm7' | 'ucs2'; units: number; segments: number; perSegment: number; characters: number };

/**
 * GSM-7 when every character is in the GSM 03.38 alphabet (the extension table ^{}\[~]|€ counts
 * twice): 160 in one message, 153 per part when split. Anything else (Arabic, Devanagari, emoji)
 * is UCS-2: 70 in one message, 67 per part (counted in UTF-16 units, so an emoji counts two).
 */
export function smsInfo(text: string): SmsInfo {
  const characters = [...text].length;
  let gsm = true;
  let units = 0;
  for (const char of text) {
    if (GSM_BASIC.includes(char)) units += 1;
    else if (GSM_EXTENDED.includes(char)) units += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    const segments = units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153);
    return { encoding: 'gsm7', units, segments, perSegment: segments > 1 ? 153 : 160, characters };
  }
  const ucs = text.length;
  const segments = ucs <= 70 ? 1 : Math.ceil(ucs / 67);
  return { encoding: 'ucs2', units: ucs, segments, perSegment: segments > 1 ? 67 : 70, characters };
}

export const SMS_MAX_SEGMENTS = 10;
export const SMS_WARN_SEGMENTS = 2;

// ------------------------------------------------------------ channel fields

/** M07-02: a WhatsApp button — a quick reply, a link (https) or a phone number (E.164). */
export type Button = { type: 'quick_reply' | 'url' | 'phone'; text: string; url: string; phone?: string };
/** M07-02: a WhatsApp media header from the asset library (instead of a text header). */
export type HeaderMedia = { type: 'image' | 'video' | 'document'; assetId: string };
export const HEADER_MEDIA_TYPES = ['image', 'video', 'document'] as const;
export type TemplateBody = {
  subject?: string;
  preheader?: string;
  header?: string;
  title?: string;
  headline?: string;
  body: string;
  footer?: string;
  buttons?: Button[];
  headerMedia?: HeaderMedia;
  buttonText?: string;
  buttonUrl?: string;
  /** M06-02: an email built from blocks (its "body" is then the blocks' words). */
  blocks?: EmailDocument;
};

/** Variables that say nothing about a person: allowed in public content (social posts, landing pages). */
export const PUBLIC_VARIABLES: readonly VariableName[] = ['brand_name', 'offer_code', 'offer_end_date', 'store_link'];

/** variables: true (any), 'public' (PUBLIC_VARIABLES only) or false (none). */
type FieldRule = { max: number; required: boolean; variables: boolean | 'public'; warnOver?: number };

/** The fields of each channel, their lengths, and whether {{variables}} are allowed in them. */
export const CHANNEL_FIELDS: Record<TemplateChannel, Record<string, FieldRule>> = {
  email: {
    subject: { max: 150, required: true, variables: true, warnOver: 60 },
    preheader: { max: 150, required: false, variables: true, warnOver: 100 },
    body: { max: 20000, required: true, variables: true },
  },
  // Meta: header text up to 60 with at most one placeholder, body up to 1,024, footer up to 60
  // without placeholders, up to 3 buttons of 25 characters (checked again by Meta at submission).
  whatsapp: {
    header: { max: 60, required: false, variables: true },
    body: { max: 1024, required: true, variables: true },
    footer: { max: 60, required: false, variables: false },
  },
  sms: { body: { max: 1600, required: true, variables: true } },
  push: {
    title: { max: 65, required: true, variables: true },
    body: { max: 240, required: true, variables: true },
  },
  social: { body: { max: 2200, required: true, variables: 'public' } },
  landing_page: {
    headline: { max: 120, required: true, variables: 'public' },
    body: { max: 5000, required: true, variables: 'public' },
    buttonText: { max: 40, required: false, variables: false },
  },
};

/** The text fields of a channel, in display order. */
export function textFields(channel: TemplateChannel): string[] {
  return Object.keys(CHANNEL_FIELDS[channel]);
}

// M07-02 (WD-43): Meta's current caps — up to 10 buttons, at most 2 links and 1 phone number, and
// the quick replies side by side (not split by a link or phone button). M05 allowed 3.
export const MAX_BUTTONS = 10;
export const MAX_URL_BUTTONS = 2;
export const MAX_PHONE_BUTTONS = 1;
export const BUTTON_TEXT_MAX = 25;

/** The stop button a marketing WhatsApp template gets (the inbound reply withdraws WhatsApp consent). */
export const OPT_OUT_BUTTON_TEXT: Record<Language, string> = { en: 'Stop promotions', ar: 'إيقاف العروض', hi: 'प्रचार बंद करें' };

function readUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export type TemplateWarning = { code: string; field?: string; params?: Record<string, string | number> };

/**
 * Reads a body for a channel: only that channel's fields, plain text, lengths, the variable syntax
 * and registry, WhatsApp buttons. Problems refuse the save; warnings are shown.
 */
export function parseBody(channel: TemplateChannel, input: unknown): { body: TemplateBody; problems: FieldProblem[]; warnings: TemplateWarning[] } {
  const problems: FieldProblem[] = [];
  const warnings: TemplateWarning[] = [];
  const rules = CHANNEL_FIELDS[channel];
  const allowed = [...Object.keys(rules), ...(channel === 'whatsapp' ? ['buttons', 'headerMedia'] : []), ...(channel === 'landing_page' ? ['buttonUrl'] : [])];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { body: { body: '' }, problems: [{ field: 'body', code: 'field_invalid' }], warnings };
  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!allowed.includes(key)) problems.push({ field: `body.${key}`, code: 'field_invalid' });
  const body: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(rules)) {
    const value = raw[field] ?? '';
    if (typeof value !== 'string') {
      problems.push({ field: `body.${field}`, code: 'field_invalid' });
      continue;
    }
    // Line ends are kept; other control characters are not text.
    const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
    if (!text) {
      if (rule.required) problems.push({ field: `body.${field}`, code: 'field_required' });
      body[field] = '';
      continue;
    }
    if (text.length > rule.max) problems.push({ field: `body.${field}`, code: 'field_too_long' });
    const parsed = parseTemplate(text);
    for (const problem of parsed.problems) problems.push({ field: `body.${field}`, code: problem.code });
    const used = parsed.tokens.filter((token) => token.kind === 'var');
    if (used.length && (!rule.variables || (rule.variables === 'public' && used.some((token) => token.kind === 'var' && !PUBLIC_VARIABLES.includes(token.name))))) problems.push({ field: `body.${field}`, code: 'template_variables_not_here' });
    // M26: personal variables are filled only in emails.
    if (channel !== 'email' && used.some((token) => token.kind === 'var' && isPersonalVariable(token.name))) problems.push({ field: `body.${field}`, code: 'template_variables_not_here' });
    if (channel === 'whatsapp' && field === 'header' && new Set(used.map((token) => token.kind === 'var' && token.name)).size > 1) problems.push({ field: 'body.header', code: 'template_whatsapp_header_variables' });
    if (rule.warnOver && text.length > rule.warnOver) warnings.push({ code: `${field}_long`, field: `body.${field}`, params: { length: text.length, limit: rule.warnOver } });
    body[field] = text;
  }
  if (channel === 'whatsapp') {
    const buttons = raw.buttons ?? [];
    const out: Button[] = [];
    if (!Array.isArray(buttons) || buttons.length > MAX_BUTTONS) problems.push({ field: 'body.buttons', code: 'template_whatsapp_buttons' });
    else
      buttons.forEach((button, index) => {
        const item = (typeof button === 'object' && button !== null ? button : {}) as Record<string, unknown>;
        const type = item.type;
        const text = typeof item.text === 'string' ? item.text.trim() : '';
        if (type !== 'quick_reply' && type !== 'url' && type !== 'phone') problems.push({ field: `body.buttons.${index}.type`, code: 'invalid_choice' });
        if (!text) problems.push({ field: `body.buttons.${index}.text`, code: 'field_required' });
        else if (text.length > BUTTON_TEXT_MAX) problems.push({ field: `body.buttons.${index}.text`, code: 'field_too_long' });
        else if (/[{}<>]/.test(text)) problems.push({ field: `body.buttons.${index}.text`, code: 'template_variables_not_here' });
        const url = type === 'url' ? readUrl(item.url) : '';
        if (type === 'url' && !url) problems.push({ field: `body.buttons.${index}.url`, code: 'field_invalid' });
        const phone = type === 'phone' && typeof item.phone === 'string' ? item.phone.replace(/[\s()-]/g, '') : '';
        if (type === 'phone' && !/^\+[1-9][0-9]{6,14}$/.test(phone)) problems.push({ field: `body.buttons.${index}.phone`, code: 'phone_invalid' });
        out.push(type === 'phone' ? { type: 'phone', text, url: '', phone } : { type: type === 'url' ? 'url' : 'quick_reply', text, url: url ?? '' });
      });
    // Meta's caps: at most 2 links and 1 phone number; the quick replies side by side.
    const kinds = out.map((button) => button.type);
    const replies = kinds.map((kind, index) => (kind === 'quick_reply' ? index : -1)).filter((index) => index >= 0);
    const split = replies.length > 1 && replies.at(-1)! - replies[0]! + 1 !== replies.length;
    if (kinds.filter((kind) => kind === 'url').length > MAX_URL_BUTTONS || kinds.filter((kind) => kind === 'phone').length > MAX_PHONE_BUTTONS || split) {
      if (!problems.some((problem) => problem.field === 'body.buttons')) problems.push({ field: 'body.buttons', code: 'template_whatsapp_buttons' });
    }
    body.buttons = out;
    // M07-02: a media header (image, video or document from the brand's asset library) replaces the text header.
    if (raw.headerMedia !== undefined && raw.headerMedia !== null && raw.headerMedia !== '') {
      const media = (typeof raw.headerMedia === 'object' ? raw.headerMedia : {}) as Record<string, unknown>;
      const mediaType = media.type;
      const assetId = typeof media.assetId === 'string' && /^[0-9a-f-]{36}$/i.test(media.assetId) ? media.assetId : null;
      if (!(HEADER_MEDIA_TYPES as readonly unknown[]).includes(mediaType)) problems.push({ field: 'body.headerMedia.type', code: 'invalid_choice' });
      if (!assetId) problems.push({ field: 'body.headerMedia.assetId', code: 'field_required' });
      if (body.header) problems.push({ field: 'body.header', code: 'template_whatsapp_header_media' });
      if (assetId && (HEADER_MEDIA_TYPES as readonly unknown[]).includes(mediaType)) body.headerMedia = { type: mediaType as HeaderMedia['type'], assetId };
    }
    // Meta refuses a body that starts or ends with a placeholder.
    const text = (body.body as string) ?? '';
    if (/^\s*\{\{/.test(text) || /\}\}[\s.!?،。]*$/.test(text)) warnings.push({ code: 'whatsapp_variable_at_edge', field: 'body.body' });
  }
  if (channel === 'landing_page') {
    const url = raw.buttonUrl === undefined || raw.buttonUrl === '' ? '' : readUrl(raw.buttonUrl);
    if (url === null) problems.push({ field: 'body.buttonUrl', code: 'field_invalid' });
    body.buttonUrl = url ?? '';
    if (body.buttonText && !body.buttonUrl) problems.push({ field: 'body.buttonUrl', code: 'field_required' });
  }
  return { body: body as TemplateBody, problems, warnings };
}

// ------------------------------------------------------------ WhatsApp numbered placeholders

/**
 * Meta numbers a template's placeholders {{1}}, {{2}}… in the order they appear (header and body
 * each from 1). The mapping is kept so the message can be filled in when sent (M07).
 */
export function whatsappMapping(body: TemplateBody): { header: { position: number; variable: VariableName }[]; body: { position: number; variable: VariableName }[]; metaHeader: string; metaBody: string } {
  const number = (text: string) => {
    const order: VariableName[] = [];
    const meta = parseTemplate(text)
      .tokens.map((token) => {
        if (token.kind === 'text') return token.text;
        if (!order.includes(token.name)) order.push(token.name);
        return `{{${order.indexOf(token.name) + 1}}}`;
      })
      .join('');
    return { mapping: order.map((variable, index) => ({ position: index + 1, variable })), meta };
  };
  const header = number(body.header ?? '');
  const main = number(body.body);
  return { header: header.mapping, body: main.mapping, metaHeader: header.meta, metaBody: main.meta };
}

// ------------------------------------------------------------ rendered fields and differences

/** Every text field rendered with values (plain text; the screens escape it). */
export function renderBody(channel: TemplateChannel, body: TemplateBody, values: Partial<Record<VariableName, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of textFields(channel)) out[field] = renderText(((body as Record<string, unknown>)[field] as string) ?? '', values);
  return out;
}

/** All the text of a body in one string (for the content checks). */
export function allText(channel: TemplateChannel, rendered: Record<string, string>, body: TemplateBody): string {
  const parts = textFields(channel).map((field) => rendered[field] ?? '');
  for (const button of body.buttons ?? []) parts.push(button.text);
  return parts.filter(Boolean).join('\n');
}

/** A block in one line, every setting included (so a colour change is a change too). */
export function describeBlock(block: unknown): string {
  if (!block || typeof block !== 'object') return String(block);
  const { id: _id, type, ...rest } = block as Record<string, unknown>;
  void _id;
  // Keys sorted: a body read back from the database (jsonb) keeps no key order.
  const parts = Object.entries(rest)
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, value]) => value !== null && value !== '' && value !== undefined)
    .map(([key, value]) => {
      if (key === 'columns' && Array.isArray(value)) return value.map((column, index) => `[${index + 1}: ${((column as { blocks?: unknown[] }).blocks ?? []).map(describeBlock).join(' / ')}]`).join(' ');
      if (Array.isArray(value)) return `${key}=${value.map((item) => (item && typeof item === 'object' ? Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v).join(' ') : String(item))).join(', ')}`;
      return `${key}=${String(value)}`;
    });
  return [String(type), ...parts].join(' · ');
}

export type BodyChange = { field: string; before: string | null; after: string | null };

/** What changed between two bodies, field by field (buttons as one line each). */
export function bodyDiff(before: TemplateBody | null, after: TemplateBody): BodyChange[] {
  const flat = (body: TemplateBody | null): Record<string, string> => {
    if (!body) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      if (key === 'buttons') (value as Button[]).forEach((button, index) => (out[`buttons.${index}`] = button.url ? `${button.text} → ${button.url}` : button.phone ? `${button.text} → ${button.phone}` : button.text));
      else if (key === 'headerMedia' && value && typeof value === 'object') out.headerMedia = `${(value as HeaderMedia).type} · ${(value as HeaderMedia).assetId}`;
      // M06-02: each block as one line ("button · label=Shop now · url={{store_link}} · …").
      else if (key === 'blocks' && value && typeof value === 'object') ((value as { blocks?: unknown[] }).blocks ?? []).forEach((block, index) => (out[`blocks.${index}`] = describeBlock(block)));
      else if (typeof value === 'string' && value) out[key] = value;
    }
    return out;
  };
  const a = flat(before);
  const b = flat(after);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((key) => a[key] !== b[key]).map((key) => ({ field: key, before: a[key] ?? null, after: b[key] ?? null }));
}

/**
 * The email as HTML for the future email builder (M06) and tests: every text escaped, line breaks
 * as <br>, paragraphs on blank lines. No template code, no attributes from the template.
 */
export function renderEmailHtml(body: TemplateBody, values: Partial<Record<VariableName, string>>, options: { direction: 'ltr' | 'rtl'; language: Language; footer: string | null }): string {
  const paragraphs = renderText(body.body, values, { html: true })
    .split(/\n{2,}/)
    .map((part) => `<p>${part.replace(/\n/g, '<br>')}</p>`)
    .join('');
  const footer = options.footer ? `<footer>${renderText(options.footer, values, { html: true }).replace(/\n/g, '<br>')}</footer>` : '';
  return `<!doctype html><html lang="${options.language}" dir="${options.direction}"><head><meta charset="utf-8"><title>${renderText(body.subject ?? '', values, { html: true })}</title></head><body>${paragraphs}${footer}</body></html>`;
}
