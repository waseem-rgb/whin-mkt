// M06-02: the email builder's block document and its renderer. An email is a versioned JSON
// document of blocks (text, image, button, columns, product, divider, social, footer), checked here
// and turned into table-based, inline-styled HTML that email clients show well (600 px wide, one
// column on phones, dark mode through prefers-color-scheme, right to left for Arabic with mirrored
// columns) plus a plain-text part. Nothing typed by a person ever becomes markup: text uses a tiny
// markup (**bold**, _italic_, [label](link), "- " and "1. " lists) that is parsed here and every
// character is escaped; links are https or one of the link variables; colours are #hex. The footer
// comes from the brand kit and always carries the unsubscribe link and the postal address (WD-38).
import type { FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { type Colours, contrastRatio, normaliseHex } from './brand-kit-rules.js';
import { escapeHtml, parseBody, parseTemplate, type TemplateBody, type TemplateWarning, type VariableName } from './template-rules.js';

export const BLOCK_SCHEMA = 'whin.email-blocks';
export const BLOCK_SCHEMA_VERSION = 1;
export const BLOCK_TYPES = ['text', 'image', 'button', 'columns', 'product', 'divider', 'social', 'footer'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
/** What a column may hold: no columns inside columns (one level only) and never the footer. */
export const COLUMN_BLOCK_TYPES = ['text', 'image', 'button', 'product', 'divider', 'social'] as const;
export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp', 'pinterest'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export const CURRENCIES = ['INR', 'AED', 'SAR', 'USD', 'EUR', 'GBP'] as const;
export type Currency = (typeof CURRENCIES)[number];
/** Variables whose value is a link: allowed as a whole link (button, image, product, text links). */
export const LINK_VARIABLES: readonly VariableName[] = ['store_link', 'unsubscribe_link', 'preferences_link'];

export const LIMITS = { blocks: 40, allBlocks: 80, text: 5000, label: 60, alt: 200, name: 120, socialLinks: 8 } as const;

export type Align = 'start' | 'center' | 'end';
export type TextBlock = { id: string; type: 'text'; style: 'heading' | 'body'; text: string; align: Align };
export type ImageBlock = { id: string; type: 'image'; assetId: string | null; url: string | null; alt: string; href: string; size: 'full' | 'half'; align: Align };
export type ButtonBlock = { id: string; type: 'button'; label: string; url: string; colour: string | null; textColour: string | null; align: Align };
export type ProductBlock = { id: string; type: 'product'; name: string; assetId: string | null; imageUrl: string | null; alt: string; price: string; currency: Currency; url: string; buttonLabel: string };
export type DividerBlock = { id: string; type: 'divider' };
export type SocialBlock = { id: string; type: 'social'; links: { network: SocialNetwork; url: string }[]; align: Align };
export type FooterBlock = { id: string; type: 'footer'; preferences: boolean };
export type InnerBlock = TextBlock | ImageBlock | ButtonBlock | ProductBlock | DividerBlock | SocialBlock;
export type ColumnsBlock = { id: string; type: 'columns'; columns: { blocks: InnerBlock[] }[] };
export type Block = InnerBlock | ColumnsBlock | FooterBlock;
export type EmailDocument = { schema: typeof BLOCK_SCHEMA; version: typeof BLOCK_SCHEMA_VERSION; blocks: Block[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRICE = /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/;

// ------------------------------------------------------------ links

/**
 * A link a block may use: an https address (no user name or password, no braces) or exactly one
 * link variable ({{store_link}}, {{unsubscribe_link}}, {{preferences_link}}). Anything else —
 * javascript:, data:, http:, mailto:, relative paths — is refused. Returns the cleaned link or null.
 */
export function readLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const variable = /^\{\{\s*([a-z_]+)\s*\}\}$/.exec(text);
  if (variable) return (LINK_VARIABLES as readonly string[]).includes(variable[1]!) ? `{{${variable[1]}}}` : null;
  if (!text || text.length > 2000 || /[{}<>"'`\s\\]/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** An image address typed in (not from the library): https only, like a link but never a variable. */
function readImageUrl(value: unknown): string | null {
  const link = readLink(value);
  return link && !link.startsWith('{{') ? link : null;
}

// ------------------------------------------------------------ the text markup

type Line = { kind: 'p'; text: string } | { kind: 'ul' | 'ol'; items: string[] };

/** Paragraphs (blank line between), line breaks inside them, and "- " / "1. " lists. */
function textLines(text: string): Line[] {
  const out: Line[] = [];
  for (const chunk of text.split(/\n{2,}/)) {
    let paragraph: string[] = [];
    const flush = () => {
      if (paragraph.length) out.push({ kind: 'p', text: paragraph.join('\n') });
      paragraph = [];
    };
    for (const line of chunk.split('\n')) {
      const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
      const kind = bullet ? 'ul' : numbered ? 'ol' : null;
      if (!kind) {
        if (line.trim()) paragraph.push(line);
        continue;
      }
      flush();
      const last = out.at(-1);
      const item = (bullet ?? numbered)![1]!;
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item] });
    }
    flush();
  }
  return out;
}

/** The text without its markup ([label](link) → label), for the plain-text part and the checks. */
export function plainOf(text: string, withLinks = false): string {
  return text
    .replace(/\[([^\]\n]{1,200})\]\(([^()\s]{0,2000})\)/g, (_, label: string, link: string) => (withLinks ? `${label} (${link})` : label))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|[\s(])_(\S(?:.*?\S)?)_(?=$|[\s.,;:!?)،])/gm, '$1$2');
}

// ------------------------------------------------------------ reading a document

type Reader = { problems: FieldProblem[]; warnings: TemplateWarning[]; ids: Set<string>; count: number; next: number };

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readAlign(value: unknown, fallback: Align = 'start'): Align {
  return value === 'start' || value === 'center' || value === 'end' ? value : fallback;
}

/** Plain text with {{variables}} from the registry: problems on the field when it is not. */
function readText(reader: Reader, field: string, value: unknown, options: { max: number; required: boolean; multiline?: boolean }): string {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    reader.problems.push({ field, code: 'field_invalid' });
    return '';
  }
  let text = (value ?? '') as string;
  text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  text = options.multiline ? text.replace(/[ \t]+\n/g, '\n').trim() : text.replace(/\s+/g, ' ').trim();
  if (!text) {
    if (options.required) reader.problems.push({ field, code: 'field_required' });
    return '';
  }
  if (text.length > options.max) reader.problems.push({ field, code: 'field_too_long' });
  for (const problem of parseTemplate(text).problems) reader.problems.push({ field, code: problem.code });
  return text;
}

function readLinkField(reader: Reader, field: string, value: unknown, required: boolean): string {
  if ((value === undefined || value === null || value === '') && !required) return '';
  const link = readLink(value);
  if (!link) reader.problems.push({ field, code: value === undefined || value === '' ? 'field_required' : 'email_block_link_invalid' });
  return link ?? '';
}

function readColour(reader: Reader, field: string, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const colour = normaliseHex(value);
  if (!colour) reader.problems.push({ field, code: 'brand_kit_colour_invalid' });
  return colour;
}

/** An image from the asset library (assetId) or an https address (url): one of the two. */
function readImage(reader: Reader, field: string, assetId: unknown, url: unknown, urlField: string): { assetId: string | null; url: string | null } {
  if (typeof assetId === 'string' && assetId) {
    if (!UUID.test(assetId)) reader.problems.push({ field, code: 'email_block_image_unusable' });
    return { assetId: assetId.toLowerCase(), url: null };
  }
  if (url === undefined || url === null || url === '') {
    reader.problems.push({ field, code: 'field_required' });
    return { assetId: null, url: null };
  }
  const clean = readImageUrl(url);
  if (!clean) reader.problems.push({ field: urlField, code: 'email_block_link_invalid' });
  return { assetId: null, url: clean };
}

function readId(reader: Reader, value: unknown): string {
  let id = typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value) && !reader.ids.has(value) ? value : '';
  while (!id || reader.ids.has(id)) id = `b${++reader.next}`;
  reader.ids.add(id);
  return id;
}

function readBlock(reader: Reader, raw: unknown, path: string, inColumn: boolean): Block | null {
  const input = object(raw);
  reader.count += 1;
  if (!input || !(BLOCK_TYPES as readonly unknown[]).includes(input.type)) {
    reader.problems.push({ field: path, code: 'email_blocks_invalid' });
    return null;
  }
  const type = input.type as BlockType;
  if (inColumn && !(COLUMN_BLOCK_TYPES as readonly string[]).includes(type)) {
    reader.problems.push({ field: path, code: 'email_block_nesting' });
    return null;
  }
  const id = readId(reader, input.id);
  const f = (name: string) => `${path}.${name}`;
  switch (type) {
    case 'text': {
      const text = readText(reader, f('text'), input.text, { max: LIMITS.text, required: true, multiline: true });
      // Every "[label](" must open a usable link (a broken one would show as text).
      for (const match of text.matchAll(/\[[^\]\n]{1,200}\]\(([^\s)]*)/g)) if (!readLink(match[1])) reader.problems.push({ field: f('text'), code: 'email_block_link_invalid' });
      return { id, type, style: input.style === 'heading' ? 'heading' : 'body', text, align: readAlign(input.align) };
    }
    case 'image': {
      const image = readImage(reader, f('image'), input.assetId, input.url, f('url'));
      return { id, type, ...image, alt: readText(reader, f('alt'), input.alt, { max: LIMITS.alt, required: true }), href: readLinkField(reader, f('href'), input.href, false), size: input.size === 'half' ? 'half' : 'full', align: readAlign(input.align, 'center') };
    }
    case 'button': {
      const block: ButtonBlock = {
        id,
        type,
        label: readText(reader, f('label'), input.label, { max: LIMITS.label, required: true }),
        url: readLinkField(reader, f('url'), input.url, true),
        colour: readColour(reader, f('colour'), input.colour),
        textColour: readColour(reader, f('textColour'), input.textColour),
        align: readAlign(input.align, 'center'),
      };
      return block;
    }
    case 'product': {
      const image = readImage(reader, f('image'), input.assetId, input.imageUrl, f('imageUrl'));
      const price = typeof input.price === 'string' ? input.price.trim() : typeof input.price === 'number' ? String(input.price) : '';
      if (!PRICE.test(price)) reader.problems.push({ field: f('price'), code: price ? 'email_block_price_invalid' : 'field_required' });
      const currency = (CURRENCIES as readonly unknown[]).includes(input.currency) ? (input.currency as Currency) : null;
      if (!currency) reader.problems.push({ field: f('currency'), code: input.currency === undefined ? 'field_required' : 'invalid_choice' });
      return {
        id,
        type,
        name: readText(reader, f('name'), input.name, { max: LIMITS.name, required: true }),
        assetId: image.assetId,
        imageUrl: image.url,
        alt: readText(reader, f('alt'), input.alt, { max: LIMITS.alt, required: true }),
        price,
        currency: currency ?? 'INR',
        url: readLinkField(reader, f('url'), input.url, true),
        buttonLabel: readText(reader, f('buttonLabel'), input.buttonLabel, { max: LIMITS.label, required: true }),
      };
    }
    case 'divider':
      return { id, type };
    case 'social': {
      const linksIn = Array.isArray(input.links) ? input.links : null;
      if (!linksIn || !linksIn.length) reader.problems.push({ field: f('links'), code: 'field_required' });
      else if (linksIn.length > LIMITS.socialLinks) reader.problems.push({ field: f('links'), code: 'field_too_long' });
      const links = (linksIn ?? []).slice(0, LIMITS.socialLinks).map((item, index) => {
        const entry = object(item) ?? {};
        const network = (SOCIAL_NETWORKS as readonly unknown[]).includes(entry.network) ? (entry.network as SocialNetwork) : null;
        if (!network) reader.problems.push({ field: f(`links.${index}.network`), code: 'invalid_choice' });
        const url = readImageUrl(entry.url);
        if (!url) reader.problems.push({ field: f(`links.${index}.url`), code: entry.url ? 'email_block_link_invalid' : 'field_required' });
        return { network: network ?? 'facebook', url: url ?? '' };
      });
      return { id, type, links, align: readAlign(input.align, 'center') };
    }
    case 'columns': {
      const columnsIn = Array.isArray(input.columns) ? input.columns : null;
      if (!columnsIn || columnsIn.length < 2 || columnsIn.length > 3) {
        reader.problems.push({ field: f('columns'), code: 'email_blocks_invalid' });
        return null;
      }
      const columns = columnsIn.map((column, index) => {
        const blocksIn = object(column)?.blocks;
        if (!Array.isArray(blocksIn)) {
          reader.problems.push({ field: f(`columns.${index}`), code: 'email_blocks_invalid' });
          return { blocks: [] };
        }
        return { blocks: blocksIn.map((child, n) => readBlock(reader, child, f(`columns.${index}.blocks.${n}`), true)).filter((block): block is InnerBlock => block !== null) };
      });
      return { id, type, columns };
    }
    case 'footer':
      return { id, type, preferences: input.preferences === true };
  }
}

/**
 * A block document from a request → the cleaned document (fresh objects: unknown keys dropped),
 * with field problems ("body.blocks.3.alt"). The footer cannot be removed: there is always exactly
 * one, and it is always the last block (added when missing, moved when elsewhere).
 */
export function parseDocument(input: unknown): { document: EmailDocument; problems: FieldProblem[]; warnings: TemplateWarning[] } {
  const reader: Reader = { problems: [], warnings: [], ids: new Set(), count: 0, next: 0 };
  const raw = object(input);
  const empty: EmailDocument = { schema: BLOCK_SCHEMA, version: BLOCK_SCHEMA_VERSION, blocks: [] };
  if (!raw || !Array.isArray(raw.blocks)) return { document: { ...empty, blocks: [{ id: 'footer', type: 'footer', preferences: false }] }, problems: [{ field: 'body.blocks', code: 'email_blocks_invalid' }], warnings: [] };
  if ((raw.schema !== undefined && raw.schema !== BLOCK_SCHEMA) || (raw.version !== undefined && raw.version !== BLOCK_SCHEMA_VERSION)) reader.problems.push({ field: 'body.blocks', code: 'email_blocks_version' });
  if (raw.blocks.length > LIMITS.blocks + 1) reader.problems.push({ field: 'body.blocks', code: 'email_blocks_too_many' });
  const blocks = raw.blocks
    .slice(0, LIMITS.allBlocks)
    .map((block, index) => readBlock(reader, block, `body.blocks.${index}`, false))
    .filter((block): block is Block => block !== null);
  if (reader.count > LIMITS.allBlocks && !reader.problems.some((problem) => problem.code === 'email_blocks_too_many')) reader.problems.push({ field: 'body.blocks', code: 'email_blocks_too_many' });
  const footers = blocks.filter((block): block is FooterBlock => block.type === 'footer');
  const content = blocks.filter((block) => block.type !== 'footer');
  const footer: FooterBlock = footers[0] ?? { id: readId(reader, 'footer'), type: 'footer', preferences: false };
  return { document: { ...empty, blocks: [...content, footer] }, problems: reader.problems, warnings: reader.warnings };
}

/** Every block, the columns' blocks included, in reading order. */
export function allBlocks(document: EmailDocument): Block[] {
  return document.blocks.flatMap<Block>((block) => (block.type === 'columns' ? [block, ...block.columns.flatMap((column) => column.blocks)] : [block]));
}

/** The library images a document uses (image and product blocks). */
export function assetIdsOf(document: EmailDocument): string[] {
  return [...new Set(allBlocks(document).flatMap((block) => ((block.type === 'image' || block.type === 'product') && block.assetId ? [block.assetId] : [])))];
}

/**
 * The words of the email (no footer, no links' addresses), as the template's "body" text: the
 * content checks, the gallery's thumbnail and the search read it.
 */
export function documentText(document: EmailDocument, language: Language): string {
  const parts: string[] = [];
  const add = (block: Block) => {
    if (block.type === 'text') parts.push(plainOf(block.text));
    else if (block.type === 'button') parts.push(block.label);
    else if (block.type === 'product') parts.push(`${block.name} · ${formatPrice(block.price, block.currency, language)}`, block.buttonLabel);
    else if (block.type === 'columns') block.columns.forEach((column) => column.blocks.forEach(add));
  };
  document.blocks.forEach(add);
  return parts.filter(Boolean).join('\n\n');
}

/**
 * An email template's body: subject and preheader as before; with "blocks", the block document is
 * read and the "body" text is made from it (never taken from the request). Without "blocks" it is
 * the M05-03 plain-text email.
 */
export function parseEmailBody(input: unknown, language: Language): { body: TemplateBody; problems: FieldProblem[]; warnings: TemplateWarning[]; document: EmailDocument | null } {
  const raw = object(input);
  if (!raw || raw.blocks === undefined) return { ...parseBody('email', input), document: null };
  const { blocks, body: _derived, ...rest } = raw;
  void _derived;
  const parsed = parseDocument(blocks);
  const text = documentText(parsed.document, language);
  const result = parseBody('email', { ...rest, body: text || ' ' });
  const problems = [...parsed.problems, ...result.problems.filter((problem) => problem.field !== 'body.body' || problem.code !== 'field_required')];
  if (!text.trim() && !problems.some((problem) => problem.field.startsWith('body.blocks'))) problems.push({ field: 'body.blocks', code: 'field_required' });
  return { body: { ...result.body, body: text, blocks: parsed.document }, problems, warnings: [...result.warnings, ...parsed.warnings], document: parsed.document };
}

// ------------------------------------------------------------ rendering

export type RenderImage = { url: string; width: number | null; height: number | null };
export type FooterText = { senderName: string; address: string; registration: string; unsubscribeLine: string; legal: string };

export type RenderContext = {
  language: Language;
  direction: 'ltr' | 'rtl';
  subject: string;
  preheader: string;
  brandName: string;
  colours: Colours;
  /** Font stacks (WD-38: emails use the stack, no web fonts are loaded). */
  fonts: { heading: string; body: string };
  logo: (RenderImage & { alt: string }) | null;
  darkLogo: (RenderImage & { alt: string }) | null;
  footer: FooterText | null;
  /** The sample contact (previews) or null: the {{variables}} are kept for the sender to fill in. */
  values: Partial<Record<VariableName, string>> | null;
  /** Library images by asset id (missing: shown as a grey box with the alt text). */
  images: Record<string, RenderImage>;
  /** auto: dark mode follows the reader's device; dark/light: forced (the builder's preview). */
  scheme: 'auto' | 'light' | 'dark';
  /**
   * M06-03: the links WHIN-MKT made itself for one recipient (unsubscribe, preferences). Used as they
   * are (they may be http:// on this computer); typed links still go through readLink.
   */
  links?: Partial<Record<'unsubscribe_link' | 'preferences_link', string>>;
};

/** The fixed words an email shows, per language. */
export const EMAIL_WORDS: Record<Language, { unsubscribe: string; preferences: string; view: string }> = {
  en: { unsubscribe: 'Unsubscribe', preferences: 'Email preferences', view: 'View' },
  ar: { unsubscribe: 'إلغاء الاشتراك', preferences: 'تفضيلات البريد', view: 'عرض' },
  hi: { unsubscribe: 'सदस्यता छोड़ें', preferences: 'ईमेल प्राथमिकताएँ', view: 'देखें' },
};

export const NETWORK_NAMES: Record<SocialNetwork, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp', pinterest: 'Pinterest' };

const LOCALES: Record<Language, string> = { en: 'en-IN', ar: 'ar-AE-u-nu-latn', hi: 'hi-IN' };

/** "1999.5" INR → "₹1,999.50" (the price is a decimal string: never a floating-point sum). */
export function formatPrice(price: string, currency: Currency, language: Language): string {
  if (!PRICE.test(price)) return `${currency} ${price}`;
  return new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency }).format(price as unknown as number);
}

const DARK = { background: '#0f1115', card: '#1a1d23', text: '#e8eaed', muted: '#a8adb7', rule: '#363b45' };
const LIGHT = { background: '#f3f4f6', muted: '#6b7280', rule: '#e5e7eb' };

/** The {{variables}} of a text: filled with the values (escaped) or kept as typed. */
function merge(text: string, ctx: RenderContext): string {
  return parseTemplate(text)
    .tokens.map((token) => {
      if (token.kind === 'text') return escapeHtml(token.text);
      if (!ctx.values) return escapeHtml(token.raw);
      const value = (Object.prototype.hasOwnProperty.call(ctx.values, token.name) && ctx.values[token.name]) || token.fallback || '';
      return escapeHtml(value);
    })
    .join('');
}

/** The same without HTML (the plain-text part). */
function mergePlain(text: string, ctx: RenderContext): string {
  return parseTemplate(text)
    .tokens.map((token) => (token.kind === 'text' ? token.text : !ctx.values ? token.raw : (Object.prototype.hasOwnProperty.call(ctx.values, token.name) && ctx.values[token.name]) || token.fallback || ''))
    .join('');
}

/** A checked link, its variable filled in for previews; an unusable one becomes "#". */
function href(link: string, ctx: RenderContext): string {
  const clean = readLink(link);
  if (!clean) return '#';
  if (clean.startsWith('{{')) {
    const own = ctx.links?.[clean.slice(2, -2) as 'unsubscribe_link' | 'preferences_link'];
    if (own) return own;
    if (!ctx.values) return clean;
    const value = ctx.values[clean.slice(2, -2) as VariableName];
    return value && readImageUrl(value) ? value : '#';
  }
  return clean;
}
const attr = (value: string) => escapeHtml(value);

function sides(ctx: RenderContext) {
  const rtl = ctx.direction === 'rtl';
  return { start: rtl ? 'right' : 'left', end: rtl ? 'left' : 'right' };
}
function alignOf(align: Align, ctx: RenderContext): string {
  return align === 'center' ? 'center' : sides(ctx)[align];
}

/** Inline markup: **bold**, _italic_, [label](link), {{variables}} kept whole; everything escaped. */
function inline(text: string, ctx: RenderContext, depth = 0): string {
  let out = '';
  let literal = '';
  const flush = () => {
    out += merge(literal, ctx);
    literal = '';
  };
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('{{', i)) {
      const close = text.indexOf('}}', i + 2);
      const end = close === -1 ? text.length : close + 2;
      literal += text.slice(i, end);
      i = end;
      continue;
    }
    if (depth < 3 && text.startsWith('**', i)) {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        flush();
        out += `<strong>${inline(text.slice(i + 2, close), ctx, depth + 1)}</strong>`;
        i = close + 2;
        continue;
      }
    }
    if (depth < 3 && text[i] === '_' && (i === 0 || /[\s(]/.test(text[i - 1]!)) && text[i + 1] && !/\s/.test(text[i + 1]!)) {
      const rest = text.slice(i + 1);
      const match = /^(\S(?:.*?\S)?)_(?=$|[\s.,;:!?)،])/.exec(rest);
      if (match) {
        flush();
        out += `<em>${inline(match[1]!, ctx, depth + 1)}</em>`;
        i += match[0].length + 1;
        continue;
      }
    }
    if (depth < 3 && text[i] === '[') {
      const match = /^\[([^\]\n]{1,200})\]\(([^()\s]{0,2000})\)/.exec(text.slice(i));
      if (match && readLink(match[2]!)) {
        flush();
        out += `<a href="${attr(href(match[2]!, ctx))}" class="wm-link" style="color:${ctx.colours.primary};text-decoration:underline;" target="_blank" rel="noopener">${inline(match[1]!, ctx, depth + 1)}</a>`;
        i += match[0].length;
        continue;
      }
    }
    literal += text[i];
    i += 1;
  }
  flush();
  return out;
}

const cell = (ctx: RenderContext, inner: string, style = '') => `<tr><td class="wm-pad wm-text" style="padding:8px 32px;font-family:${attr(ctx.fonts.body)};color:${ctx.colours.text};${style}">${inner}</td></tr>`;

function renderText(block: TextBlock, ctx: RenderContext): string {
  const heading = block.style === 'heading';
  const align = alignOf(block.align, ctx);
  const font = heading ? ctx.fonts.heading : ctx.fonts.body;
  const size = heading ? 'font-size:24px;line-height:1.3;font-weight:700;' : 'font-size:16px;line-height:1.6;';
  const pad = sides(ctx).start;
  const parts = textLines(block.text).map((line) => {
    if (line.kind === 'p') {
      const html = line.text.split('\n').map((part) => inline(part, ctx)).join('<br>');
      return heading ? `<h2 style="margin:0 0 8px;${size}font-family:${attr(font)};">${html}</h2>` : `<p style="margin:0 0 12px;">${html}</p>`;
    }
    const items = line.items.map((item) => `<li style="margin:0 0 4px;">${inline(item, ctx)}</li>`).join('');
    return `<${line.kind} style="margin:0 0 12px;padding:0;padding-${pad}:24px;">${items}</${line.kind}>`;
  });
  return `<div style="text-align:${align};font-family:${attr(font)};${size}" dir="${ctx.direction}">${parts.join('')}</div>`;
}

function imageTag(source: { assetId: string | null; url: string | null }, alt: string, width: number, ctx: RenderContext): string {
  const image = source.assetId ? ctx.images[source.assetId] : source.url ? { url: source.url, width: null, height: null } : null;
  const altText = merge(alt, ctx);
  if (!image) return `<div style="width:100%;max-width:${width}px;padding:32px 8px;background:${LIGHT.rule};color:${LIGHT.muted};font-family:${attr(ctx.fonts.body)};font-size:14px;text-align:center;">${altText}</div>`;
  return `<img src="${attr(image.url)}" alt="${altText}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;outline:none;text-decoration:none;margin:0 auto;">`;
}

function renderImage(block: ImageBlock, ctx: RenderContext, width: number): string {
  const size = block.size === 'half' ? Math.round(width / 2) : width;
  const tag = imageTag(block, block.alt, size, ctx);
  const linked = block.href ? `<a href="${attr(href(block.href, ctx))}" target="_blank" rel="noopener">${tag}</a>` : tag;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${alignOf(block.align, ctx)}" style="margin:0 auto;"><tr><td>${linked}</td></tr></table>`;
}

function buttonHtml(label: string, link: string, colours: { background: string; text: string }, align: string, ctx: RenderContext): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" style="margin:${align === 'center' ? '0 auto' : '0'};"><tr><td class="wm-button" bgcolor="${colours.background}" style="border-radius:6px;background:${colours.background};"><a href="${attr(href(link, ctx))}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-family:${attr(ctx.fonts.body)};font-size:16px;font-weight:600;line-height:1.2;color:${colours.text};text-decoration:none;border-radius:6px;">${merge(label, ctx)}</a></td></tr></table>`;
}

function renderButton(block: ButtonBlock, ctx: RenderContext): string {
  return buttonHtml(block.label, block.url, { background: block.colour ?? ctx.colours.primary, text: block.textColour ?? ctx.colours.buttonText }, alignOf(block.align, ctx), ctx);
}

function renderProduct(block: ProductBlock, ctx: RenderContext, width: number): string {
  const image = imageTag({ assetId: block.assetId, url: block.imageUrl }, block.alt, Math.min(width, 536), ctx);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${ctx.direction}"><tr><td style="padding:0 0 12px;text-align:center;"><a href="${attr(href(block.url, ctx))}" target="_blank" rel="noopener">${image}</a></td></tr><tr><td class="wm-text" style="text-align:center;font-family:${attr(ctx.fonts.heading)};font-size:18px;font-weight:700;color:${ctx.colours.text};padding:0 0 4px;">${merge(block.name, ctx)}</td></tr><tr><td class="wm-text" style="text-align:center;font-family:${attr(ctx.fonts.body)};font-size:16px;color:${ctx.colours.text};padding:0 0 12px;"><bdi>${escapeHtml(formatPrice(block.price, block.currency, ctx.language))}</bdi></td></tr><tr><td align="center">${buttonHtml(block.buttonLabel, block.url, { background: ctx.colours.primary, text: ctx.colours.buttonText }, 'center', ctx)}</td></tr></table>`;
}

function renderSocial(block: SocialBlock, ctx: RenderContext): string {
  const links = block.links.map((link) => `<a href="${attr(href(link.url, ctx))}" class="wm-link" target="_blank" rel="noopener" style="color:${ctx.colours.primary};font-family:${attr(ctx.fonts.body)};font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(NETWORK_NAMES[link.network])}</a>`);
  return `<div style="text-align:${alignOf(block.align, ctx)};">${links.join(`<span class="wm-muted" style="color:${LIGHT.muted};padding:0 8px;">·</span>`)}</div>`;
}

const divider = () => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="wm-rule" style="border-top:1px solid ${LIGHT.rule};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table>`;

/** One block as the inside of a cell (width: the room it has, for images). */
function blockInner(block: InnerBlock, ctx: RenderContext, width: number): string {
  switch (block.type) {
    case 'text':
      return renderText(block, ctx);
    case 'image':
      return renderImage(block, ctx, width);
    case 'button':
      return renderButton(block, ctx);
    case 'product':
      return renderProduct(block, ctx, width);
    case 'divider':
      return divider();
    case 'social':
      return renderSocial(block, ctx);
  }
}

function renderColumns(block: ColumnsBlock, ctx: RenderContext): string {
  const count = block.columns.length;
  const share = Math.floor(100 / count);
  const width = Math.floor((536 - (count - 1) * 16) / count);
  // dir on the row: the first column sits on the right in Arabic (mirrored); on phones the columns
  // stack in reading order.
  const columns = block.columns
    .map((column) => {
      const inner = column.blocks.map((child) => `<tr><td style="padding:0 0 12px;">${blockInner(child, ctx, width)}</td></tr>`).join('');
      return `<td class="wm-col" width="${share}%" valign="top" dir="${ctx.direction}" style="width:${share}%;max-width:${width + 16}px;padding:0 8px;vertical-align:top;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table></td>`;
    })
    .join('');
  return `<tr><td class="wm-pad" style="padding:8px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${ctx.direction}"><tr>${columns}</tr></table></td></tr>`;
}

/**
 * The footer line with its {{unsubscribe_link}} / {{preferences_link}} as links. When the words
 * just before the placeholder end with a colon ("Unsubscribe: {{unsubscribe_link}}"), those words
 * become the link; otherwise the link reads "Unsubscribe" / "Email preferences".
 */
function footerLine(line: string, ctx: RenderContext): string {
  const words = EMAIL_WORDS[ctx.language];
  const parts = line.split(/(\{\{\s*(?:unsubscribe_link|preferences_link)\s*\}\})/);
  let out = '';
  for (const part of parts) {
    const name = /^\{\{\s*(unsubscribe_link|preferences_link)\s*\}\}$/.exec(part)?.[1];
    if (!name) {
      out += merge(part, ctx);
      continue;
    }
    let label = name === 'unsubscribe_link' ? words.unsubscribe : words.preferences;
    // The words before the placeholder, up to the end of the previous sentence, ending with ":".
    const before = /(^|[.!?؟।]\s+)([^.!?؟।:]{1,80}):\s*$/.exec(out);
    if (before) {
      out = out.slice(0, before.index + before[1]!.length);
      label = before[2]!.trim();
      out += `<a href="${attr(href(`{{${name}}}`, ctx))}" class="wm-muted" style="color:${LIGHT.muted};text-decoration:underline;" target="_blank" rel="noopener">${label}</a>`;
      continue;
    }
    out += `<a href="${attr(href(`{{${name}}}`, ctx))}" class="wm-muted" style="color:${LIGHT.muted};text-decoration:underline;" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  }
  return out;
}

/** The footer's lines: always the postal address (when the kit has one) and always an unsubscribe link. */
export function footerLines(footer: FooterText | null, preferences: boolean): string[] {
  const lines = footer ? [footer.senderName, footer.address, footer.registration, footer.unsubscribeLine, footer.legal].filter(Boolean) : [];
  if (!lines.some((line) => /\{\{\s*unsubscribe_link\s*\}\}/.test(line))) lines.push('{{unsubscribe_link}}');
  if (preferences && !lines.some((line) => /\{\{\s*preferences_link\s*\}\}/.test(line))) lines.push('{{preferences_link}}');
  return lines;
}

function renderFooter(block: FooterBlock, ctx: RenderContext): string {
  const lines = footerLines(ctx.footer, block.preferences).map((line) => footerLine(line, ctx).replace(/\n/g, '<br>'));
  return `<tr><td class="wm-pad wm-footer" style="padding:24px 32px 32px;border-top:1px solid ${LIGHT.rule};font-family:${attr(ctx.fonts.body)};font-size:12px;line-height:1.6;color:${LIGHT.muted};text-align:${sides(ctx).start};"><div class="wm-muted" dir="${ctx.direction}">${lines.map((line) => `<p style="margin:0 0 6px;">${line}</p>`).join('')}</div></td></tr>`;
}

function darkCss(ctx: RenderContext, prefix: string): string {
  const link = contrastRatio(ctx.colours.primary, DARK.card) >= 4.5 ? ctx.colours.primary : '#8ab4f8';
  const p = (selector: string) => `${prefix}${selector}`;
  return [
    `${p('.wm-bg')}{background:${DARK.background}!important;}`,
    `${p('.wm-card')}{background:${DARK.card}!important;}`,
    `${p('.wm-text')},${p('.wm-text h2')},${p('.wm-text p')},${p('.wm-text li')}{color:${DARK.text}!important;}`,
    `${p('.wm-muted')},${p('.wm-footer')},${p('.wm-footer a')}{color:${DARK.muted}!important;}`,
    `${p('.wm-link')}{color:${link}!important;}`,
    `${p('.wm-rule')},${p('.wm-footer')}{border-color:${DARK.rule}!important;}`,
    `${p('.wm-logo-light')}{display:none!important;}`,
    `${p('.wm-logo-dark')}{display:block!important;max-height:none!important;overflow:visible!important;}`,
  ].join('');
}

function renderLogo(ctx: RenderContext): string {
  if (!ctx.logo) return `<tr><td class="wm-pad wm-text" style="padding:24px 32px 8px;font-family:${attr(ctx.fonts.heading)};font-size:20px;font-weight:700;color:${ctx.colours.primary};text-align:${sides(ctx).start};"><span class="wm-link">${escapeHtml(ctx.brandName)}</span></td></tr>`;
  const img = (logo: RenderImage & { alt: string }) => `<img src="${attr(logo.url)}" alt="${escapeHtml(logo.alt)}" width="160" style="display:block;width:160px;max-width:160px;height:auto;border:0;">`;
  const dark = ctx.darkLogo ? `<div class="wm-logo-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${img(ctx.darkLogo)}</div>` : '';
  return `<tr><td class="wm-pad" align="${sides(ctx).start}" style="padding:24px 32px 8px;text-align:${sides(ctx).start};"><div class="${ctx.darkLogo ? 'wm-logo-light' : ''}">${img(ctx.logo)}</div>${dark}</td></tr>`;
}

/**
 * The block document as an email: { html, text }. Table layout, inline styles, no scripts, no event
 * handlers, no forms, no external style sheets or fonts. The footer is rendered last whatever the
 * document holds (it is added when missing).
 */
export function renderDocument(documentIn: EmailDocument, ctx: RenderContext): { html: string; text: string } {
  const document = documentIn.blocks.some((block) => block.type === 'footer') ? documentIn : { ...documentIn, blocks: [...documentIn.blocks, { id: 'footer', type: 'footer' as const, preferences: false }] };
  const content = document.blocks.filter((block) => block.type !== 'footer');
  const footer = document.blocks.find((block): block is FooterBlock => block.type === 'footer')!;
  const rows = content
    .map((block) => {
      if (block.type === 'columns') return renderColumns(block, ctx);
      if (block.type === 'divider') return `<tr><td class="wm-pad" style="padding:12px 32px;">${divider()}</td></tr>`;
      return cell(ctx, blockInner(block, ctx, 536));
    })
    .join('');
  const darkRules = ctx.scheme === 'auto' ? `@media (prefers-color-scheme: dark){${darkCss(ctx, '')}}${darkCss(ctx, '[data-ogsc] ')}` : ctx.scheme === 'dark' ? darkCss(ctx, '') : '';
  const style = [
    'body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;}',
    'table{border-collapse:collapse;}',
    'img{border:0;line-height:100%;outline:none;text-decoration:none;}',
    '@media only screen and (max-width:620px){.wm-container{width:100%!important;max-width:100%!important;}.wm-col{display:block!important;width:100%!important;max-width:100%!important;padding:0 0 8px!important;}.wm-pad{padding-left:16px!important;padding-right:16px!important;}}',
    darkRules,
  ].join('');
  const colorScheme = ctx.scheme === 'light' ? 'light only' : 'light dark';
  const preheader = ctx.preheader ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;" aria-hidden="true">${merge(ctx.preheader, ctx)}</div>` : '';
  const html =
    `<!doctype html><html lang="${ctx.language}" dir="${ctx.direction}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="x-apple-disable-message-reformatting">` +
    `<meta name="color-scheme" content="${colorScheme}"><meta name="supported-color-schemes" content="${colorScheme}">` +
    `<title>${merge(ctx.subject, ctx)}</title><style>${style}</style></head>` +
    `<body class="wm-bg" style="margin:0;padding:0;background:${LIGHT.background};">${preheader}` +
    `<table role="presentation" class="wm-bg" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${ctx.direction}" style="background:${LIGHT.background};"><tr><td align="center" style="padding:24px 8px;">` +
    `<table role="presentation" class="wm-container wm-card" width="600" cellpadding="0" cellspacing="0" border="0" dir="${ctx.direction}" style="width:600px;max-width:600px;background:${ctx.colours.background};border-radius:8px;">` +
    `${renderLogo(ctx)}${rows}${renderFooter(footer, ctx)}</table></td></tr></table></body></html>`;
  return { html, text: renderPlain(document, ctx) };
}

/** The plain-text part: the words, links written out, the footer with its links. */
function renderPlain(document: EmailDocument, ctx: RenderContext): string {
  const parts: string[] = [];
  const link = (value: string) => href(value, ctx);
  const add = (block: Block) => {
    switch (block.type) {
      case 'text':
        parts.push(
          textLines(mergePlain(plainOf(block.text, true), ctx))
            .map((line) => (line.kind === 'p' ? line.text : line.items.map((item, index) => (line.kind === 'ul' ? `- ${item}` : `${index + 1}. ${item}`)).join('\n')))
            .join('\n\n'),
        );
        break;
      case 'image':
        if (block.href) parts.push(`${mergePlain(block.alt, ctx)}: ${link(block.href)}`);
        break;
      case 'button':
        parts.push(`${mergePlain(block.label, ctx)}: ${link(block.url)}`);
        break;
      case 'product':
        parts.push(`${mergePlain(block.name, ctx)} — ${formatPrice(block.price, block.currency, ctx.language)}\n${mergePlain(block.buttonLabel, ctx)}: ${link(block.url)}`);
        break;
      case 'divider':
        parts.push('—————');
        break;
      case 'social':
        parts.push(block.links.map((item) => `${NETWORK_NAMES[item.network]}: ${item.url}`).join('\n'));
        break;
      case 'columns':
        block.columns.forEach((column) => column.blocks.forEach(add));
        break;
      case 'footer': {
        const words = EMAIL_WORDS[ctx.language];
        // The same rule as footerLine: words before the placeholder ending with ":" are the label
        // ("Unsubscribe: {{unsubscribe_link}}" → "Unsubscribe: <link>", never "Unsubscribe: Unsubscribe: <link>").
        const lines = footerLines(ctx.footer, block.preferences).map((line) =>
          mergePlain(
            line.replace(/\{\{\s*(unsubscribe_link|preferences_link)\s*\}\}/g, (_match, name: string, offset: number) => {
              const url = link(`{{${name}}}`);
              if (/(^|[.!?؟।]\s+)([^.!?؟।:]{1,80}):\s*$/.test(line.slice(0, offset))) return url;
              return `${name === 'unsubscribe_link' ? words.unsubscribe : words.preferences}: ${url}`;
            }),
            ctx,
          ),
        );
        parts.push(`—————\n${lines.join('\n')}`);
        break;
      }
    }
  };
  const content = document.blocks.filter((block) => block.type !== 'footer');
  content.forEach(add);
  add(document.blocks.find((block) => block.type === 'footer')!);
  return parts.filter(Boolean).join('\n\n');
}

/** A starting document: the brand's greeting, a button to the store, the footer. */
export function starterDocument(language: Language): EmailDocument {
  const words = {
    en: { heading: 'Hello {{first_name|there}}', text: 'Write your message here.', button: 'Shop now' },
    ar: { heading: 'مرحبًا {{first_name|بك}}', text: 'اكتب رسالتك هنا.', button: 'تسوّق الآن' },
    hi: { heading: 'नमस्ते {{first_name|दोस्त}}', text: 'अपना संदेश यहाँ लिखें।', button: 'अभी खरीदें' },
  }[language];
  return {
    schema: BLOCK_SCHEMA,
    version: BLOCK_SCHEMA_VERSION,
    blocks: [
      { id: 'b1', type: 'text', style: 'heading', text: words.heading, align: 'start' },
      { id: 'b2', type: 'text', style: 'body', text: words.text, align: 'start' },
      { id: 'b3', type: 'button', label: words.button, url: '{{store_link}}', colour: null, textColour: null, align: 'center' },
      { id: 'footer', type: 'footer', preferences: false },
    ],
  };
}

/** Each library image a document uses, with the field its problem belongs to. */
export function assetRefs(document: EmailDocument): { assetId: string; field: string }[] {
  const out: { assetId: string; field: string }[] = [];
  const visit = (block: Block, path: string) => {
    if ((block.type === 'image' || block.type === 'product') && block.assetId) out.push({ assetId: block.assetId, field: `${path}.image` });
    if (block.type === 'columns') block.columns.forEach((column, c) => column.blocks.forEach((child, n) => visit(child, `${path}.columns.${c}.blocks.${n}`)));
  };
  document.blocks.forEach((block, index) => visit(block, `body.blocks.${index}`));
  return out;
}

/** Buttons whose own colours are hard to read (below WCAG AA 4.5 for normal text): a warning. */
export function buttonContrastWarnings(document: EmailDocument, colours: Colours): TemplateWarning[] {
  const out: TemplateWarning[] = [];
  const visit = (block: Block, path: string) => {
    if (block.type === 'button' && (block.colour || block.textColour)) {
      const ratio = contrastRatio(block.textColour ?? colours.buttonText, block.colour ?? colours.primary);
      if (ratio < 4.5) out.push({ code: 'email_button_contrast', field: `${path}.colour`, params: { ratio: (Math.floor(ratio * 100) / 100).toFixed(2) } });
    }
    if (block.type === 'columns') block.columns.forEach((column, c) => column.blocks.forEach((child, n) => visit(child, `${path}.columns.${c}.blocks.${n}`)));
  };
  document.blocks.forEach((block, index) => visit(block, `body.blocks.${index}`));
  return out;
}
