// M08-02 / M08-03: the landing page (and pop-up) block document and its renderer. A page is a JSON
// document of blocks (hero, text, image, button, columns, form, features, testimonial, FAQ,
// countdown, video, footer), checked here and turned into one standalone, responsive HTML page for
// the web (not email tables): CSS grid and logical properties, so `dir="rtl"` mirrors the layout for
// Arabic. Nothing typed by a person ever becomes markup: text uses the email builder's tiny markup
// (**bold**, _italic_, [label](link), "- " / "1. " lists), every character is escaped, there are no
// {{variables}} (pages are the same for everyone), links are https:// or "#<block id>" on the page,
// colours come from the brand kit only, videos only from YouTube (nocookie) and Vimeo (do-not-track).
// The page has no inline script and no style attributes: one <style> element allowed by its hash,
// scripts only from this app (/t/frame.js, /t/<site key>.js).
// No runtime imports: the seed script renders its sample pages with this file too.
import { createHash } from 'node:crypto';
import type { FieldProblem } from '../../errors/api-error.js';
import type { ErrorCode } from '../../errors/messages.js';

export const PAGE_SCHEMA = 'whin.page-blocks';
export const PAGE_SCHEMA_VERSION = 1;
export const PAGE_BLOCK_TYPES = ['hero', 'text', 'image', 'button', 'columns', 'form', 'features', 'testimonial', 'faq', 'countdown', 'video', 'footer'] as const;
export type PageBlockType = (typeof PAGE_BLOCK_TYPES)[number];
/** What a column holds (one level only). */
export const PAGE_COLUMN_TYPES = ['text', 'image', 'button'] as const;
/** What a pop-up may hold (M08-03). */
export const POPUP_BLOCK_TYPES = ['text', 'image', 'button', 'form', 'countdown'] as const;
export const PAGE_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

export const PAGE_LIMITS = { blocks: 40, popupBlocks: 8, text: 5000, heading: 160, short: 300, label: 60, alt: 200, items: 12, faq: 20, seoTitle: 70, seoDescription: 160 } as const;

export type Align = 'start' | 'center' | 'end';
export type HeroBlock = { id: string; type: 'hero'; heading: string; text: string; buttonLabel: string; buttonUrl: string; assetId: string | null; alt: string; layout: 'centered' | 'split' };
export type TextBlock = { id: string; type: 'text'; style: 'heading' | 'body'; text: string; align: Align };
export type ImageBlock = { id: string; type: 'image'; assetId: string | null; alt: string; href: string; size: 'full' | 'half'; align: Align };
export type ButtonBlock = { id: string; type: 'button'; label: string; url: string; variant: 'primary' | 'secondary'; align: Align };
export type FormBlock = { id: string; type: 'form'; formId: string | null; heading: string };
export type FeaturesBlock = { id: string; type: 'features'; heading: string; items: { title: string; text: string }[] };
export type TestimonialBlock = { id: string; type: 'testimonial'; quote: string; name: string; role: string; assetId: string | null };
export type FaqBlock = { id: string; type: 'faq'; heading: string; items: { question: string; answer: string }[] };
export type CountdownBlock = { id: string; type: 'countdown'; heading: string; endsAt: string; endedText: string };
export type VideoBlock = { id: string; type: 'video'; url: string; title: string };
export type FooterBlock = { id: string; type: 'footer'; showNotice: true };
export type ColumnBlock = TextBlock | ImageBlock | ButtonBlock;
export type ColumnsBlock = { id: string; type: 'columns'; columns: { blocks: ColumnBlock[] }[] };
export type PageBlock = HeroBlock | TextBlock | ImageBlock | ButtonBlock | ColumnsBlock | FormBlock | FeaturesBlock | TestimonialBlock | FaqBlock | CountdownBlock | VideoBlock | FooterBlock;
export type PageSeo = { title: string; description: string; ogImageAssetId: string | null };
export type PageDocument = { schema: typeof PAGE_SCHEMA; version: typeof PAGE_SCHEMA_VERSION; seo: PageSeo; blocks: PageBlock[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BLOCK_ID = /^[A-Za-z0-9_-]{1,40}$/;

// ------------------------------------------------------------ links and videos

/**
 * A link a page may use: an https address (no user name or password) or "#<block id>" (a block on
 * the same page). Anything else — javascript:, data:, http:, mailto:, relative paths — is refused.
 */
export function readPageLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^#[A-Za-z0-9_-]{1,40}$/.test(text)) return text;
  if (!text || text.length > 2000 || /[{}<>"'`\s\\]/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** YouTube and Vimeo addresses only, turned into their privacy-friendly player address. */
export function videoEmbed(value: unknown): { provider: 'youtube' | 'vimeo'; id: string; src: string } | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let id: string | null = null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = /^\/(?:embed|shorts|live)\/([^/]+)$/.exec(url.pathname)?.[1] ?? null;
  } else if (host === 'youtu.be') id = /^\/([^/]+)$/.exec(url.pathname)?.[1] ?? null;
  if (id !== null) return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? { provider: 'youtube', id, src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const vimeo = /^\/(?:video\/)?(\d{4,12})$/.exec(url.pathname)?.[1];
    return vimeo ? { provider: 'vimeo', id: vimeo, src: `https://player.vimeo.com/video/${vimeo}?dnt=1` } : null;
  }
  return null;
}

// ------------------------------------------------------------ reading a document

type Reader = { problems: FieldProblem[]; ids: Set<string>; next: number; count: number };

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const readAlign = (value: unknown, fallback: Align = 'start'): Align => (value === 'start' || value === 'center' || value === 'end' ? value : fallback);

function readText(reader: Reader, field: string, value: unknown, options: { max: number; required?: boolean; multiline?: boolean }): string {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    reader.problems.push({ field, code: 'field_invalid' });
    return '';
  }
  let text = ((value ?? '') as string).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  text = options.multiline ? text.replace(/[ \t]+\n/g, '\n').trim() : text.replace(/\s+/g, ' ').trim();
  if (!text) {
    if (options.required) reader.problems.push({ field, code: 'field_required' });
    return '';
  }
  if (text.length > options.max) reader.problems.push({ field, code: 'field_too_long' });
  return text;
}

function readLinkField(reader: Reader, field: string, value: unknown, required: boolean): string {
  if ((value === undefined || value === null || value === '') && !required) return '';
  const link = readPageLink(value);
  if (!link) reader.problems.push({ field, code: value === undefined || value === '' ? 'field_required' : 'page_link_invalid' });
  return link ?? (typeof value === 'string' ? value.slice(0, 2000) : '');
}

function readAsset(reader: Reader, field: string, value: unknown, required: boolean): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) reader.problems.push({ field, code: 'field_required' });
    return null;
  }
  if (typeof value !== 'string' || !UUID.test(value)) {
    reader.problems.push({ field, code: 'page_image_unusable' });
    return null;
  }
  return value.toLowerCase();
}

function readId(reader: Reader, value: unknown): string {
  let id = typeof value === 'string' && BLOCK_ID.test(value) && !reader.ids.has(value) ? value : '';
  while (!id || reader.ids.has(id)) id = `b${++reader.next}`;
  reader.ids.add(id);
  return id;
}

/** Every "[label](" in a text must open a usable link. */
function checkTextLinks(reader: Reader, field: string, text: string) {
  for (const match of text.matchAll(/\[[^\]\n]{1,200}\]\(([^\s)]*)/g)) if (!readPageLink(match[1])) reader.problems.push({ field, code: 'page_link_invalid' });
}

function readBlock(reader: Reader, raw: unknown, path: string, allowed: readonly string[]): PageBlock | null {
  const input = object(raw);
  reader.count += 1;
  if (!input || !(PAGE_BLOCK_TYPES as readonly unknown[]).includes(input.type)) {
    reader.problems.push({ field: path, code: 'page_blocks_invalid' });
    return null;
  }
  if (!allowed.includes(input.type as string)) {
    reader.problems.push({ field: path, code: 'page_block_not_allowed' });
    return null;
  }
  const type = input.type as PageBlockType;
  const id = readId(reader, input.id);
  const f = (name: string) => `${path}.${name}`;
  switch (type) {
    case 'hero': {
      const buttonLabel = readText(reader, f('buttonLabel'), input.buttonLabel, { max: PAGE_LIMITS.label });
      const assetId = readAsset(reader, f('assetId'), input.assetId, false);
      const text = readText(reader, f('text'), input.text, { max: PAGE_LIMITS.short * 2, multiline: true });
      // M08 fix round 1, CW-6: a bad link in the hero's text is refused too (as in a text block).
      checkTextLinks(reader, f('text'), text);
      return {
        id,
        type,
        heading: readText(reader, f('heading'), input.heading, { max: PAGE_LIMITS.heading, required: true }),
        text,
        buttonLabel,
        buttonUrl: readLinkField(reader, f('buttonUrl'), input.buttonUrl, Boolean(buttonLabel)),
        assetId,
        alt: readText(reader, f('alt'), input.alt, { max: PAGE_LIMITS.alt, required: Boolean(assetId) }),
        layout: input.layout === 'split' ? 'split' : 'centered',
      };
    }
    case 'text': {
      const text = readText(reader, f('text'), input.text, { max: PAGE_LIMITS.text, required: true, multiline: true });
      checkTextLinks(reader, f('text'), text);
      return { id, type, style: input.style === 'heading' ? 'heading' : 'body', text, align: readAlign(input.align) };
    }
    case 'image':
      return {
        id,
        type,
        assetId: readAsset(reader, f('assetId'), input.assetId, true),
        alt: readText(reader, f('alt'), input.alt, { max: PAGE_LIMITS.alt, required: true }),
        href: readLinkField(reader, f('href'), input.href, false),
        size: input.size === 'half' ? 'half' : 'full',
        align: readAlign(input.align, 'center'),
      };
    case 'button':
      return {
        id,
        type,
        label: readText(reader, f('label'), input.label, { max: PAGE_LIMITS.label, required: true }),
        url: readLinkField(reader, f('url'), input.url, true),
        variant: input.variant === 'secondary' ? 'secondary' : 'primary',
        align: readAlign(input.align, 'center'),
      };
    case 'columns': {
      const columns = Array.isArray(input.columns) ? input.columns : [];
      if (columns.length < 2 || columns.length > 3) reader.problems.push({ field: f('columns'), code: 'page_columns_count' });
      return {
        id,
        type,
        columns: columns.slice(0, 3).map((column, c) => {
          const blocks = Array.isArray(object(column)?.blocks) ? (object(column)!.blocks as unknown[]) : [];
          if (blocks.length > 6) reader.problems.push({ field: f(`columns.${c}.blocks`), code: 'page_too_many_blocks' });
          return { blocks: blocks.slice(0, 6).map((inner, i) => readBlock(reader, inner, f(`columns.${c}.blocks.${i}`), PAGE_COLUMN_TYPES)).filter((block): block is ColumnBlock => block !== null) };
        }),
      };
    }
    case 'form': {
      const formId = typeof input.formId === 'string' && UUID.test(input.formId) ? input.formId.toLowerCase() : null;
      if (!formId) reader.problems.push({ field: f('formId'), code: input.formId ? 'page_form_unusable' : 'field_required' });
      return { id, type, formId, heading: readText(reader, f('heading'), input.heading, { max: PAGE_LIMITS.heading }) };
    }
    case 'features': {
      const items = Array.isArray(input.items) ? input.items : [];
      if (!items.length) reader.problems.push({ field: f('items'), code: 'field_required' });
      if (items.length > PAGE_LIMITS.items) reader.problems.push({ field: f('items'), code: 'page_too_many_items' });
      return {
        id,
        type,
        heading: readText(reader, f('heading'), input.heading, { max: PAGE_LIMITS.heading }),
        items: items.slice(0, PAGE_LIMITS.items).map((item, i) => ({
          title: readText(reader, f(`items.${i}.title`), object(item)?.title, { max: 80, required: true }),
          text: readText(reader, f(`items.${i}.text`), object(item)?.text, { max: PAGE_LIMITS.short, multiline: true }),
        })),
      };
    }
    case 'testimonial':
      return {
        id,
        type,
        quote: readText(reader, f('quote'), input.quote, { max: 600, required: true, multiline: true }),
        name: readText(reader, f('name'), input.name, { max: 80, required: true }),
        role: readText(reader, f('role'), input.role, { max: 80 }),
        assetId: readAsset(reader, f('assetId'), input.assetId, false),
      };
    case 'faq': {
      const items = Array.isArray(input.items) ? input.items : [];
      if (!items.length) reader.problems.push({ field: f('items'), code: 'field_required' });
      if (items.length > PAGE_LIMITS.faq) reader.problems.push({ field: f('items'), code: 'page_too_many_items' });
      return {
        id,
        type,
        heading: readText(reader, f('heading'), input.heading, { max: PAGE_LIMITS.heading }),
        items: items.slice(0, PAGE_LIMITS.faq).map((item, i) => {
          const answer = readText(reader, f(`items.${i}.answer`), object(item)?.answer, { max: 2000, required: true, multiline: true });
          checkTextLinks(reader, f(`items.${i}.answer`), answer);
          return { question: readText(reader, f(`items.${i}.question`), object(item)?.question, { max: 200, required: true }), answer };
        }),
      };
    }
    case 'countdown': {
      const endsAt = typeof input.endsAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(input.endsAt) && !Number.isNaN(Date.parse(input.endsAt)) ? new Date(input.endsAt).toISOString() : '';
      if (!endsAt) reader.problems.push({ field: f('endsAt'), code: input.endsAt ? 'field_invalid' : 'field_required' });
      return { id, type, heading: readText(reader, f('heading'), input.heading, { max: PAGE_LIMITS.heading }), endsAt, endedText: readText(reader, f('endedText'), input.endedText, { max: 200 }) };
    }
    case 'video': {
      const url = typeof input.url === 'string' ? input.url.trim() : '';
      if (!url) reader.problems.push({ field: f('url'), code: 'field_required' });
      else if (!videoEmbed(url)) reader.problems.push({ field: f('url'), code: 'page_video_host' });
      return { id, type, url: url.slice(0, 500), title: readText(reader, f('title'), input.title, { max: 120, required: true }) };
    }
    case 'footer':
      return { id, type, showNotice: true };
  }
}

/**
 * Checks a page (or a pop-up variant's) document: unknown blocks and fields are dropped, ids made
 * unique, text cleaned; problems name the field ("blocks.2.url"). A page always ends with one footer.
 */
export function parsePageDocument(input: unknown, options: { popup?: boolean } = {}): { document: PageDocument; problems: FieldProblem[] } {
  const reader: Reader = { problems: [], ids: new Set(), next: 0, count: 0 };
  const raw = object(input);
  if (!raw || (raw.schema !== undefined && raw.schema !== PAGE_SCHEMA)) {
    return { document: emptyDocument(), problems: [{ field: 'document', code: 'page_blocks_invalid' }] };
  }
  const blocksIn = Array.isArray(raw.blocks) ? raw.blocks : [];
  const max = options.popup ? PAGE_LIMITS.popupBlocks : PAGE_LIMITS.blocks;
  if (blocksIn.length > max) reader.problems.push({ field: 'blocks', code: 'page_too_many_blocks' });
  const allowed: readonly string[] = options.popup ? POPUP_BLOCK_TYPES : PAGE_BLOCK_TYPES;
  const blocks = blocksIn.slice(0, max).map((block, i) => readBlock(reader, block, `blocks.${i}`, allowed)).filter((block): block is PageBlock => block !== null);
  if (!options.popup) {
    // Exactly one footer, always last (the privacy notice link is on every page).
    const footer = blocks.find((block) => block.type === 'footer') ?? { id: readId(reader, 'footer'), type: 'footer' as const, showNotice: true as const };
    const content = blocks.filter((block) => block.type !== 'footer');
    blocks.length = 0;
    blocks.push(...content, footer);
  }
  if (!blocks.some((block) => block.type !== 'footer')) reader.problems.push({ field: 'blocks', code: 'page_empty' });
  const seoIn = object(raw.seo) ?? {};
  const seo: PageSeo = {
    title: readText(reader, 'seo.title', seoIn.title, { max: PAGE_LIMITS.seoTitle }),
    description: readText(reader, 'seo.description', seoIn.description, { max: PAGE_LIMITS.seoDescription }),
    ogImageAssetId: readAsset(reader, 'seo.ogImageAssetId', seoIn.ogImageAssetId, false),
  };
  // A "#id" link must name a block of this page.
  const ids = new Set(allBlocks({ blocks }).map((block) => block.id));
  for (const [path, link] of linksOf(blocks)) if (link.startsWith('#') && !ids.has(link.slice(1))) reader.problems.push({ field: path, code: 'page_link_invalid' });
  return { document: { schema: PAGE_SCHEMA, version: PAGE_SCHEMA_VERSION, seo, blocks }, problems: reader.problems };
}

export function emptyDocument(): PageDocument {
  return { schema: PAGE_SCHEMA, version: PAGE_SCHEMA_VERSION, seo: { title: '', description: '', ogImageAssetId: null }, blocks: [{ id: 'footer', type: 'footer', showNotice: true }] };
}

function linksOf(blocks: PageBlock[], prefix = 'blocks'): [string, string][] {
  const out: [string, string][] = [];
  blocks.forEach((block, i) => {
    const at = `${prefix}.${i}`;
    if (block.type === 'hero' && block.buttonUrl) out.push([`${at}.buttonUrl`, block.buttonUrl]);
    if (block.type === 'button' && block.url) out.push([`${at}.url`, block.url]);
    if (block.type === 'image' && block.href) out.push([`${at}.href`, block.href]);
    if (block.type === 'columns') block.columns.forEach((column, c) => out.push(...linksOf(column.blocks, `${at}.columns.${c}.blocks`)));
  });
  return out;
}

/** Every block, those inside columns included. */
export function allBlocks(document: Pick<PageDocument, 'blocks'>): PageBlock[] {
  return document.blocks.flatMap((block): PageBlock[] => (block.type === 'columns' ? [block, ...block.columns.flatMap((column) => column.blocks)] : [block]));
}

/** The library pictures a document uses (images, hero, testimonial, the OG picture). */
export function pageAssetIds(document: PageDocument): string[] {
  const ids = new Set<string>();
  for (const block of allBlocks(document)) {
    if ((block.type === 'image' || block.type === 'hero' || block.type === 'testimonial') && block.assetId) ids.add(block.assetId);
  }
  if (document.seo?.ogImageAssetId) ids.add(document.seo.ogImageAssetId);
  return [...ids];
}

/** The forms a document embeds. */
export function pageFormIds(document: Pick<PageDocument, 'blocks'>): string[] {
  return [...new Set(allBlocks(document).flatMap((block) => (block.type === 'form' && block.formId ? [block.formId] : [])))];
}

export function hasVideo(document: Pick<PageDocument, 'blocks'>): boolean {
  return allBlocks(document).some((block) => block.type === 'video');
}

// ------------------------------------------------------------ rendering

export type RenderPicture = { url: string; width: number | null; height: number | null };
export type PageRenderContext = {
  language: PageLanguage;
  direction: 'ltr' | 'rtl';
  brandName: string;
  colours: { primary: string; secondary: string; accent: string; text: string; background: string; buttonText: string };
  fonts: { heading: string; body: string };
  logo: { url: string; alt: string } | null;
  footer: { senderName: string; address: string; registration: string; legal: string } | null;
  notice: { text: string; url: string | null };
  images: Record<string, RenderPicture>;
  /** The forms by id: their public key and name. A form that is not usable shows nothing. */
  forms: Record<string, { publicKey: string; name: string }>;
  /** What answers from this page's forms name (lp_<page key> or pu_<pop-up id>_<variant>). */
  via: string | null;
  /** The scripts the page loads (this app's own, by path). */
  scripts: string[];
  /** Words of the page itself in its language. */
  words: { ended: string; days: string; hours: string; minutes: string; seconds: string; formMissing: string; video: string };
  /** "preview": inside the builder (no scripts, forms shown as a box); "popup": inside a pop-up frame. */
  mode: 'page' | 'preview' | 'popup';
  title: string;
  description: string;
  /** Absolute address of the OG picture (or null). */
  ogImage: string | null;
};

export const PAGE_WORDS: Record<PageLanguage, PageRenderContext['words']> = {
  en: { ended: 'This offer has ended.', days: 'days', hours: 'hours', minutes: 'minutes', seconds: 'seconds', formMissing: 'This form is not available.', video: 'Video' },
  ar: { ended: 'انتهى هذا العرض.', days: 'أيام', hours: 'ساعات', minutes: 'دقائق', seconds: 'ثوانٍ', formMissing: 'هذا النموذج غير متاح.', video: 'فيديو' },
  hi: { ended: 'यह ऑफ़र समाप्त हो गया है।', days: 'दिन', hours: 'घंटे', minutes: 'मिनट', seconds: 'सेकंड', formMissing: 'यह फ़ॉर्म उपलब्ध नहीं है।', video: 'वीडियो' },
};

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const attr = escapeHtml;
const HEX = /^#[0-9a-f]{6}$/i;
const colour = (value: string, fallback: string) => (HEX.test(value) ? value.toLowerCase() : fallback);
/** A font stack as the kit gives it, kept to safe characters. */
const fontStack = (value: string) => value.replace(/[^A-Za-z0-9 ,'\-]/g, '').slice(0, 300) || 'system-ui, sans-serif';

function href(link: string): string {
  const clean = readPageLink(link);
  if (!clean) return '#';
  return clean.startsWith('#') ? `#${clean.slice(1)}` : clean;
}
const external = (link: string) => (link.startsWith('#') ? '' : ' target="_blank" rel="noopener"');

/** Inline markup: **bold**, _italic_, [label](link); everything escaped. */
export function inlineMarkup(text: string, depth = 0): string {
  let out = '';
  let literal = '';
  const flush = () => {
    out += escapeHtml(literal);
    literal = '';
  };
  let i = 0;
  while (i < text.length) {
    if (depth < 3 && text.startsWith('**', i)) {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        flush();
        out += `<strong>${inlineMarkup(text.slice(i + 2, close), depth + 1)}</strong>`;
        i = close + 2;
        continue;
      }
    }
    if (depth < 3 && text[i] === '_' && (i === 0 || /[\s(]/.test(text[i - 1]!)) && text[i + 1] && !/\s/.test(text[i + 1]!)) {
      const match = /^(\S(?:.*?\S)?)_(?=$|[\s.,;:!?)،])/.exec(text.slice(i + 1));
      if (match) {
        flush();
        out += `<em>${inlineMarkup(match[1]!, depth + 1)}</em>`;
        i += match[0].length + 1;
        continue;
      }
    }
    if (depth < 3 && text[i] === '[') {
      const match = /^\[([^\]\n]{1,200})\]\(([^()\s]{0,2000})\)/.exec(text.slice(i));
      if (match && readPageLink(match[2]!)) {
        flush();
        out += `<a href="${attr(href(match[2]!))}"${external(match[2]!)}>${inlineMarkup(match[1]!, depth + 1)}</a>`;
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

/** Paragraphs (blank line between), line breaks and "- " / "1. " lists. */
export function richText(text: string): string {
  const out: string[] = [];
  for (const chunk of text.split(/\n{2,}/)) {
    let paragraph: string[] = [];
    let list: { kind: 'ul' | 'ol'; items: string[] } | null = null;
    const flush = () => {
      if (paragraph.length) out.push(`<p>${paragraph.map((line) => inlineMarkup(line)).join('<br>')}</p>`);
      paragraph = [];
    };
    const flushList = () => {
      if (list) out.push(`<${list.kind}>${list.items.map((item) => `<li>${inlineMarkup(item)}</li>`).join('')}</${list.kind}>`);
      list = null;
    };
    for (const line of chunk.split('\n')) {
      const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
      const kind = bullet ? 'ul' : numbered ? 'ol' : null;
      if (!kind) {
        flushList();
        if (line.trim()) paragraph.push(line);
        continue;
      }
      flush();
      const current = list as { kind: 'ul' | 'ol'; items: string[] } | null;
      if (current && current.kind === kind) current.items.push((bullet ?? numbered)![1]!);
      else {
        flushList();
        list = { kind, items: [(bullet ?? numbered)![1]!] };
      }
    }
    flush();
    flushList();
  }
  return out.join('');
}

function picture(ctx: PageRenderContext, assetId: string | null, alt: string, className: string): string {
  const image = assetId ? ctx.images[assetId] : undefined;
  if (!image) return `<div class="wp-picture-missing ${className}" role="img" aria-label="${attr(alt)}"></div>`;
  const size = image.width && image.height ? ` width="${image.width}" height="${image.height}"` : '';
  return `<img class="${className}" src="${attr(image.url)}" alt="${attr(alt)}"${size} loading="lazy" decoding="async">`;
}

function buttonHtml(label: string, link: string, variant: 'primary' | 'secondary'): string {
  return `<a class="wp-button wp-button-${variant}" href="${attr(href(link))}"${external(link)}>${escapeHtml(label)}</a>`;
}

function formFrame(ctx: PageRenderContext, block: FormBlock): string {
  const form = block.formId ? ctx.forms[block.formId] : undefined;
  if (!form) return `<p class="wp-muted">${escapeHtml(ctx.words.formMissing)}</p>`;
  if (ctx.mode === 'preview') return `<div class="wp-form-placeholder"><strong>${escapeHtml(form.name)}</strong></div>`;
  const query = new URLSearchParams({ embed: '1', lang: ctx.language });
  if (ctx.via) query.set('via', ctx.via);
  return `<iframe class="wp-form-frame" data-whin-form-frame="${attr(form.publicKey)}" src="/f/${attr(form.publicKey)}?${attr(query.toString())}" title="${attr(form.name)}" loading="lazy"></iframe>`;
}

function countdownHtml(ctx: PageRenderContext, block: CountdownBlock): string {
  const parts = (['days', 'hours', 'minutes', 'seconds'] as const)
    .map((unit) => `<span class="wp-countdown-part"><span class="wp-countdown-value" data-unit="${unit}">–</span><span class="wp-countdown-unit">${escapeHtml(ctx.words[unit])}</span></span>`)
    .join('');
  const ended = escapeHtml(block.endedText || ctx.words.ended);
  return `${block.heading ? `<h2>${escapeHtml(block.heading)}</h2>` : ''}<div class="wp-countdown" data-ends-at="${attr(block.endsAt)}" data-ended="${ended}" role="timer">${parts}</div>`;
}

function columnBlock(ctx: PageRenderContext, block: ColumnBlock): string {
  if (block.type === 'text') return `<div class="wp-text wp-align-${block.align}${block.style === 'heading' ? ' wp-text-heading' : ''}">${block.style === 'heading' ? `<h2>${inlineMarkup(block.text.replace(/\n+/g, ' '))}</h2>` : richText(block.text)}</div>`;
  if (block.type === 'image') {
    const img = picture(ctx, block.assetId, block.alt, `wp-image wp-image-${block.size}`);
    return `<div class="wp-figure wp-align-${block.align}">${block.href ? `<a href="${attr(href(block.href))}"${external(block.href)}>${img}</a>` : img}</div>`;
  }
  return `<div class="wp-align-${block.align}">${buttonHtml(block.label, block.url, block.variant)}</div>`;
}

function blockHtml(ctx: PageRenderContext, block: PageBlock): string {
  const id = ` id="${attr(block.id)}"`;
  switch (block.type) {
    case 'hero': {
      const media = block.assetId ? `<div class="wp-hero-media">${picture(ctx, block.assetId, block.alt, 'wp-hero-image')}</div>` : '';
      const button = block.buttonLabel && block.buttonUrl ? `<p class="wp-hero-action">${buttonHtml(block.buttonLabel, block.buttonUrl, 'primary')}</p>` : '';
      return `<section${id} class="wp-hero wp-hero-${block.layout}${media ? ' has-media' : ''}"><div class="wp-inner wp-hero-grid"><div class="wp-hero-copy"><h1>${escapeHtml(block.heading)}</h1>${block.text ? richText(block.text) : ''}${button}</div>${media}</div></section>`;
    }
    case 'text':
    case 'image':
    case 'button':
      return `<section${id} class="wp-section"><div class="wp-inner">${columnBlock(ctx, block)}</div></section>`;
    case 'columns':
      return `<section${id} class="wp-section"><div class="wp-inner wp-columns wp-columns-${block.columns.length}">${block.columns.map((column) => `<div class="wp-column">${column.blocks.map((inner) => columnBlock(ctx, inner)).join('')}</div>`).join('')}</div></section>`;
    case 'form':
      return `<section${id} class="wp-section wp-form-section"><div class="wp-inner wp-narrow">${block.heading ? `<h2>${escapeHtml(block.heading)}</h2>` : ''}${formFrame(ctx, block)}</div></section>`;
    case 'features':
      return `<section${id} class="wp-section"><div class="wp-inner">${block.heading ? `<h2 class="wp-center">${escapeHtml(block.heading)}</h2>` : ''}<ul class="wp-features">${block.items.map((item) => `<li class="wp-feature"><h3>${escapeHtml(item.title)}</h3>${item.text ? richText(item.text) : ''}</li>`).join('')}</ul></div></section>`;
    case 'testimonial': {
      const photo = block.assetId ? picture(ctx, block.assetId, block.name, 'wp-avatar') : '';
      return `<section${id} class="wp-section"><div class="wp-inner wp-narrow"><figure class="wp-testimonial"><blockquote>${richText(block.quote)}</blockquote><figcaption>${photo}<span><strong>${escapeHtml(block.name)}</strong>${block.role ? `<span class="wp-muted">${escapeHtml(block.role)}</span>` : ''}</span></figcaption></figure></div></section>`;
    }
    case 'faq':
      return `<section${id} class="wp-section"><div class="wp-inner wp-narrow">${block.heading ? `<h2>${escapeHtml(block.heading)}</h2>` : ''}${block.items.map((item) => `<details class="wp-faq"><summary>${escapeHtml(item.question)}</summary>${richText(item.answer)}</details>`).join('')}</div></section>`;
    case 'countdown':
      return `<section${id} class="wp-section wp-center"><div class="wp-inner">${countdownHtml(ctx, block)}</div></section>`;
    case 'video': {
      const video = videoEmbed(block.url);
      const inner =
        !video || ctx.mode === 'preview'
          ? `<div class="wp-video-placeholder">${escapeHtml(block.title || ctx.words.video)}</div>`
          : `<iframe class="wp-video-frame" src="${attr(video.src)}" title="${attr(block.title)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
      return `<section${id} class="wp-section"><div class="wp-inner"><div class="wp-video">${inner}</div></div></section>`;
    }
    case 'footer': {
      const lines = ctx.footer ? [ctx.footer.senderName, ctx.footer.address, ctx.footer.registration, ctx.footer.legal].filter((line) => line && !line.includes('{{')) : [ctx.brandName];
      const notice = ctx.notice.url ? `<p><a href="${attr(ctx.notice.url)}" target="_blank" rel="noopener">${escapeHtml(ctx.notice.text)}</a></p>` : '';
      return `<footer${id} class="wp-footer"><div class="wp-inner">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}${notice}</div></footer>`;
    }
  }
}

/** The page's CSS: brand kit colours and fonts as variables; logical properties (mirrors in RTL). */
export function pageCss(ctx: PageRenderContext): string {
  const c = ctx.colours;
  return [
    `:root{--wp-primary:${colour(c.primary, '#1d4ed8')};--wp-secondary:${colour(c.secondary, '#0f766e')};--wp-accent:${colour(c.accent, '#f59e0b')};--wp-text:${colour(c.text, '#111827')};--wp-bg:${colour(c.background, '#ffffff')};--wp-button-text:${colour(c.buttonText, '#ffffff')};--wp-heading-font:${fontStack(ctx.fonts.heading)};--wp-body-font:${fontStack(ctx.fonts.body)};}`,
    '*,*::before,*::after{box-sizing:border-box}',
    'html{-webkit-text-size-adjust:100%}',
    'body{margin:0;background:var(--wp-bg);color:var(--wp-text);font-family:var(--wp-body-font);font-size:17px;line-height:1.6}',
    'h1,h2,h3{font-family:var(--wp-heading-font);line-height:1.25;margin:0 0 .5em}',
    'h1{font-size:clamp(2rem,5vw,3.2rem)}h2{font-size:clamp(1.4rem,3vw,2rem)}h3{font-size:1.15rem}',
    'p{margin:0 0 1em}ul,ol{margin:0 0 1em;padding-inline-start:1.4em}',
    'a{color:var(--wp-primary)}a:focus-visible,summary:focus-visible{outline:3px solid var(--wp-accent);outline-offset:2px}',
    'img{max-inline-size:100%;block-size:auto}',
    '.wp-inner{max-inline-size:1080px;margin-inline:auto;padding-inline:20px}',
    '.wp-narrow{max-inline-size:720px}',
    '.wp-center{text-align:center}.wp-muted{opacity:.75}',
    '.wp-align-start{text-align:start}.wp-align-center{text-align:center}.wp-align-end{text-align:end}',
    '.wp-header{padding-block:16px;border-block-end:1px solid color-mix(in srgb,var(--wp-text) 12%,transparent)}',
    '.wp-header .wp-inner{display:flex;align-items:center;gap:12px}.wp-logo{max-block-size:44px;inline-size:auto}.wp-brand{font-family:var(--wp-heading-font);font-weight:700;font-size:1.2rem}',
    '.wp-section{padding-block:32px}',
    '.wp-hero{padding-block:56px;background:color-mix(in srgb,var(--wp-primary) 8%,var(--wp-bg))}',
    '.wp-hero-grid{display:grid;gap:32px;align-items:center}',
    '.wp-hero-centered .wp-hero-copy{text-align:center;max-inline-size:760px;margin-inline:auto}',
    '.wp-hero-image{inline-size:100%;border-radius:12px;display:block}',
    '.wp-hero-action{margin-block-start:24px}',
    '.wp-button{display:inline-block;min-block-size:44px;padding:12px 28px;border-radius:8px;font-weight:600;text-decoration:none;line-height:1.25;border:2px solid var(--wp-primary)}',
    '.wp-button-primary{background:var(--wp-primary);color:var(--wp-button-text)}',
    '.wp-button-secondary{background:transparent;color:var(--wp-primary)}',
    '.wp-figure{margin:0}.wp-image{display:inline-block;border-radius:8px}.wp-image-half{max-inline-size:50%}',
    '.wp-picture-missing{display:block;min-block-size:160px;border-radius:8px;background:color-mix(in srgb,var(--wp-text) 8%,transparent)}',
    '.wp-columns{display:grid;gap:24px}',
    '.wp-features{list-style:none;padding:0;margin:0;display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}',
    '.wp-feature{padding:20px;border-radius:12px;background:color-mix(in srgb,var(--wp-secondary) 8%,var(--wp-bg));border-inline-start:4px solid var(--wp-secondary)}',
    '.wp-testimonial{margin:0;padding:24px;border-radius:12px;background:color-mix(in srgb,var(--wp-accent) 10%,var(--wp-bg))}',
    '.wp-testimonial blockquote{margin:0 0 16px;font-size:1.15rem;font-style:italic}',
    '.wp-testimonial figcaption{display:flex;align-items:center;gap:12px}.wp-testimonial figcaption>span{display:grid}',
    '.wp-avatar{inline-size:56px;block-size:56px;border-radius:50%;object-fit:cover}',
    '.wp-faq{border-block-end:1px solid color-mix(in srgb,var(--wp-text) 15%,transparent);padding-block:12px}',
    '.wp-faq summary{cursor:pointer;font-weight:600;min-block-size:44px;display:flex;align-items:center}',
    '.wp-countdown{display:flex;justify-content:center;gap:12px;flex-wrap:wrap}',
    '.wp-countdown-part{display:grid;min-inline-size:72px;padding:12px;border-radius:8px;background:var(--wp-primary);color:var(--wp-button-text)}',
    '.wp-countdown-value{font-size:1.8rem;font-weight:700;font-variant-numeric:tabular-nums}.wp-countdown-unit{font-size:.85rem}',
    '.wp-video{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}',
    '.wp-video-frame{position:absolute;inset:0;inline-size:100%;block-size:100%;border:0}',
    '.wp-video-placeholder{display:flex;align-items:center;justify-content:center;block-size:100%;color:#fff;font-weight:600}',
    '.wp-form-frame{inline-size:100%;min-block-size:520px;border:0;display:block}',
    '.wp-form-placeholder{padding:32px;border:2px dashed color-mix(in srgb,var(--wp-text) 25%,transparent);border-radius:12px;text-align:center}',
    '.wp-footer{margin-block-start:32px;padding-block:28px;font-size:.9rem;background:color-mix(in srgb,var(--wp-text) 6%,var(--wp-bg))}',
    '.wp-footer p{margin:0 0 .4em}',
    '.wp-popup .wp-section{padding-block:12px}.wp-popup .wp-inner{padding-inline:20px}.wp-popup{font-size:16px}.wp-popup main{padding-block-start:36px}',
    '@media (min-width:768px){.wp-hero-split.has-media .wp-hero-grid{grid-template-columns:1fr 1fr}.wp-columns-2{grid-template-columns:1fr 1fr}.wp-columns-3{grid-template-columns:1fr 1fr 1fr}.wp-section{padding-block:48px}}',
    '@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}',
    'html{scroll-behavior:smooth}',
  ].join('\n');
}

/** sha256 of a text, as a CSP source ('sha256-…'). */
export function cspHash(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/**
 * The page's Content-Security-Policy: nothing inline but the one <style> (by its hash), scripts and
 * pictures only from this site, frames only for this site's forms and the allowed video players.
 * A published page may not be framed by anyone; a pop-up frame may be framed by any site.
 */
export function pageCsp(styleHash: string, options: { frameAncestors: 'none' | 'any'; video: boolean }): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src ${styleHash}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src 'self'${options.video ? ' https://www.youtube-nocookie.com https://player.vimeo.com' : ''}`,
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    options.frameAncestors === 'any' ? 'frame-ancestors *' : "frame-ancestors 'none'",
  ].join('; ');
}

/** The whole page: standalone HTML and the policy that goes with it. */
export function renderPage(document: PageDocument, ctx: PageRenderContext): { html: string; csp: string } {
  const css = pageCss(ctx);
  const popup = ctx.mode === 'popup';
  const header = popup
    ? ''
    : `<header class="wp-header"><div class="wp-inner">${ctx.logo ? `<img class="wp-logo" src="${attr(ctx.logo.url)}" alt="${attr(ctx.logo.alt)}">` : `<span class="wp-brand">${escapeHtml(ctx.brandName)}</span>`}</div></header>`;
  const body = document.blocks.map((block) => blockHtml(ctx, block)).join('\n');
  const title = ctx.title || ctx.brandName;
  const meta = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    ctx.description ? `<meta name="description" content="${attr(ctx.description)}">` : '',
    popup || ctx.mode === 'preview' ? '<meta name="robots" content="noindex">' : '',
    `<meta property="og:title" content="${attr(title)}">`,
    ctx.description ? `<meta property="og:description" content="${attr(ctx.description)}">` : '',
    ctx.ogImage ? `<meta property="og:image" content="${attr(ctx.ogImage)}">` : '',
    '<meta property="og:type" content="website">',
    '<meta name="referrer" content="strict-origin-when-cross-origin">',
  ]
    .filter(Boolean)
    .join('\n');
  const scripts = ctx.mode === 'preview' ? '' : ctx.scripts.filter((src) => /^\/t\/[A-Za-z0-9_.-]{1,60}$/.test(src)).map((src) => `<script src="${attr(src)}" defer></script>`).join('');
  const html = `<!DOCTYPE html>
<html lang="${ctx.language}" dir="${ctx.direction}">
<head>
${meta}
<style>${css}</style>
${scripts}
</head>
<body${popup ? ' class="wp-popup"' : ''}>
${header}<main>
${body}
</main>
</body>
</html>
`;
  return { html, csp: pageCsp(cspHash(css), { frameAncestors: popup ? 'any' : 'none', video: hasVideo(document) }) };
}

// ------------------------------------------------------------ starter templates

export const PAGE_TEMPLATES = ['blank', 'offer', 'lead_magnet', 'event', 'launch'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

type TemplateWords = {
  offerHeading: string; offerText: string; offerButton: string; offerFeatures: string; f1: string; f1t: string; f2: string; f2t: string; f3: string; f3t: string; endsIn: string; formHeading: string; faqHeading: string; q1: string; a1: string; q2: string; a2: string;
  magnetHeading: string; magnetText: string; magnetButton: string; magnetList: string;
  eventHeading: string; eventText: string; eventButton: string; eventWhen: string; quote: string; quoteName: string; quoteRole: string;
  launchHeading: string; launchText: string; launchButton: string; launchBody: string;
};

const TEMPLATE_WORDS: Record<PageLanguage, TemplateWords> = {
  en: {
    offerHeading: 'Our biggest offer of the season', offerText: 'Save up to 30% on bestsellers, for a few days only.', offerButton: 'Claim the offer', offerFeatures: 'Why shop with us',
    f1: 'Free delivery', f1t: 'On every order above the minimum.', f2: 'Easy returns', f2t: 'Changed your mind? Return within 14 days.', f3: 'Secure payment', f3t: 'Cards, UPI and wallets.',
    endsIn: 'The offer ends in', formHeading: 'Get the offer in your inbox', faqHeading: 'Questions', q1: 'How long does the offer last?', a1: 'Until the timer above reaches zero.', q2: 'Can I combine offers?', a2: 'One offer per order.',
    magnetHeading: 'Download our free guide', magnetText: 'Practical tips you can use today.', magnetButton: 'Get the guide', magnetList: '- Ideas you can use straight away\n- Checklists to print\n- Written by our experts',
    eventHeading: 'Join us at our event', eventText: 'An evening of demos, talks and offers for guests.', eventButton: 'Save my seat', eventWhen: 'Doors open in', quote: 'The best event of the year for our family.', quoteName: 'A happy guest', quoteRole: 'Last year',
    launchHeading: 'Meet our new collection', launchText: 'Designed for everyday life, made to last.', launchButton: 'See the collection', launchBody: 'Every piece is chosen by our team and tested at home before it reaches you.',
  },
  ar: {
    offerHeading: 'أكبر عروض الموسم', offerText: 'وفّر حتى 30٪ على الأكثر مبيعًا، لأيام قليلة فقط.', offerButton: 'احصل على العرض', offerFeatures: 'لماذا تتسوق معنا',
    f1: 'توصيل مجاني', f1t: 'على كل طلب فوق الحد الأدنى.', f2: 'إرجاع سهل', f2t: 'غيّرت رأيك؟ أرجِع خلال 14 يومًا.', f3: 'دفع آمن', f3t: 'البطاقات والمحافظ الإلكترونية.',
    endsIn: 'ينتهي العرض خلال', formHeading: 'احصل على العرض في بريدك', faqHeading: 'أسئلة', q1: 'كم يستمر العرض؟', a1: 'حتى يصل العدّاد أعلاه إلى الصفر.', q2: 'هل يمكن الجمع بين العروض؟', a2: 'عرض واحد لكل طلب.',
    magnetHeading: 'حمّل دليلنا المجاني', magnetText: 'نصائح عملية يمكنك استخدامها اليوم.', magnetButton: 'احصل على الدليل', magnetList: '- أفكار تستخدمها فورًا\n- قوائم تحقق للطباعة\n- كتبها خبراؤنا',
    eventHeading: 'انضم إلينا في فعاليتنا', eventText: 'أمسية من العروض التوضيحية والحوارات والعروض للضيوف.', eventButton: 'احجز مقعدي', eventWhen: 'تُفتح الأبواب خلال', quote: 'أفضل فعالية في السنة لعائلتنا.', quoteName: 'ضيف سعيد', quoteRole: 'العام الماضي',
    launchHeading: 'تعرّف على مجموعتنا الجديدة', launchText: 'مصممة للحياة اليومية، ومصنوعة لتدوم.', launchButton: 'شاهد المجموعة', launchBody: 'كل قطعة يختارها فريقنا ويجربها في المنزل قبل أن تصل إليك.',
  },
  hi: {
    offerHeading: 'इस मौसम का सबसे बड़ा ऑफ़र', offerText: 'बेस्टसेलर पर 30% तक की बचत, सिर्फ़ कुछ दिनों के लिए।', offerButton: 'ऑफ़र पाएँ', offerFeatures: 'हमसे ख़रीदारी क्यों करें',
    f1: 'मुफ़्त डिलीवरी', f1t: 'न्यूनतम राशि से ऊपर हर ऑर्डर पर।', f2: 'आसान वापसी', f2t: 'मन बदल गया? 14 दिनों में लौटाएँ।', f3: 'सुरक्षित भुगतान', f3t: 'कार्ड, UPI और वॉलेट।',
    endsIn: 'ऑफ़र ख़त्म होने में', formHeading: 'ऑफ़र अपने इनबॉक्स में पाएँ', faqHeading: 'सवाल', q1: 'ऑफ़र कब तक है?', a1: 'जब तक ऊपर का टाइमर शून्य न हो जाए।', q2: 'क्या ऑफ़र जोड़े जा सकते हैं?', a2: 'हर ऑर्डर पर एक ऑफ़र।',
    magnetHeading: 'हमारी मुफ़्त गाइड डाउनलोड करें', magnetText: 'आज ही काम आने वाले व्यावहारिक सुझाव।', magnetButton: 'गाइड पाएँ', magnetList: '- तुरंत काम आने वाले विचार\n- प्रिंट करने लायक चेकलिस्ट\n- हमारे विशेषज्ञों द्वारा लिखी',
    eventHeading: 'हमारे कार्यक्रम में शामिल हों', eventText: 'मेहमानों के लिए डेमो, बातचीत और ऑफ़र की एक शाम।', eventButton: 'मेरी सीट बुक करें', eventWhen: 'दरवाज़े खुलने में', quote: 'हमारे परिवार के लिए साल का सबसे अच्छा कार्यक्रम।', quoteName: 'एक ख़ुश मेहमान', quoteRole: 'पिछले साल',
    launchHeading: 'हमारा नया कलेक्शन देखें', launchText: 'रोज़मर्रा की ज़िंदगी के लिए बना, लंबे समय तक चलने वाला।', launchButton: 'कलेक्शन देखें', launchBody: 'हर चीज़ हमारी टीम चुनती है और आप तक पहुँचने से पहले घर पर परखती है।',
  },
};

/** A starter page in one language. `formId`: the brand's form to put in (else no form block). */
export function templateDocument(template: PageTemplate, language: PageLanguage, options: { formId: string | null; now: Date }): PageDocument {
  const w = TEMPLATE_WORDS[language];
  const inTwoWeeks = new Date(options.now.getTime() + 14 * 86_400_000);
  inTwoWeeks.setUTCHours(18, 30, 0, 0);
  const form = (heading: string): PageBlock[] => (options.formId ? [{ id: 'form', type: 'form', formId: options.formId, heading }] : []);
  const footer: FooterBlock = { id: 'footer', type: 'footer', showNotice: true };
  const target = options.formId ? '#form' : '';
  let blocks: PageBlock[];
  let title = '';
  switch (template) {
    case 'blank':
      blocks = [{ id: 'hero', type: 'hero', heading: w.launchHeading, text: '', buttonLabel: '', buttonUrl: '', assetId: null, alt: '', layout: 'centered' }, footer];
      title = w.launchHeading;
      break;
    case 'offer':
      title = w.offerHeading;
      blocks = [
        { id: 'hero', type: 'hero', heading: w.offerHeading, text: w.offerText, buttonLabel: target ? w.offerButton : '', buttonUrl: target, assetId: null, alt: '', layout: 'centered' },
        { id: 'countdown', type: 'countdown', heading: w.endsIn, endsAt: inTwoWeeks.toISOString(), endedText: '' },
        { id: 'features', type: 'features', heading: w.offerFeatures, items: [{ title: w.f1, text: w.f1t }, { title: w.f2, text: w.f2t }, { title: w.f3, text: w.f3t }] },
        ...form(w.formHeading),
        { id: 'faq', type: 'faq', heading: w.faqHeading, items: [{ question: w.q1, answer: w.a1 }, { question: w.q2, answer: w.a2 }] },
        footer,
      ];
      break;
    case 'lead_magnet':
      title = w.magnetHeading;
      blocks = [
        { id: 'hero', type: 'hero', heading: w.magnetHeading, text: w.magnetText, buttonLabel: target ? w.magnetButton : '', buttonUrl: target, assetId: null, alt: '', layout: 'split' },
        { id: 'list', type: 'text', style: 'body', text: w.magnetList, align: 'start' },
        ...form(w.magnetButton),
        footer,
      ];
      break;
    case 'event':
      title = w.eventHeading;
      blocks = [
        { id: 'hero', type: 'hero', heading: w.eventHeading, text: w.eventText, buttonLabel: target ? w.eventButton : '', buttonUrl: target, assetId: null, alt: '', layout: 'centered' },
        { id: 'countdown', type: 'countdown', heading: w.eventWhen, endsAt: inTwoWeeks.toISOString(), endedText: '' },
        { id: 'quote', type: 'testimonial', quote: w.quote, name: w.quoteName, role: w.quoteRole, assetId: null },
        ...form(w.eventButton),
        footer,
      ];
      break;
    case 'launch':
      title = w.launchHeading;
      blocks = [
        { id: 'hero', type: 'hero', heading: w.launchHeading, text: w.launchText, buttonLabel: target ? w.launchButton : '', buttonUrl: target, assetId: null, alt: '', layout: 'split' },
        { id: 'body', type: 'text', style: 'body', text: w.launchBody, align: 'center' },
        { id: 'features', type: 'features', heading: w.offerFeatures, items: [{ title: w.f1, text: w.f1t }, { title: w.f2, text: w.f2t }, { title: w.f3, text: w.f3t }] },
        ...form(w.formHeading),
        footer,
      ];
      break;
  }
  return { schema: PAGE_SCHEMA, version: PAGE_SCHEMA_VERSION, seo: { title, description: '', ogImageAssetId: null }, blocks };
}

/** A page address part from a name: "Diwali gift guide" → "diwali-gift-guide" (Latin letters and digits). */
export function slugFrom(name: string, fallback = 'page'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  return slug || fallback;
}

export const SLUG = /^[a-z0-9]([a-z0-9-]{0,58}[a-z0-9])?$/;

export type PageProblemCode = ErrorCode;
