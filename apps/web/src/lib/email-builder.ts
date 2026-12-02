// M06-02: the email builder's block document on the screen — the same shape the API checks and
// renders (apps/api/src/modules/content/email-blocks.ts), new blocks, moving them, and the markup
// buttons of the text block. The API is the judge: it cleans the document and renders the preview.
import type { MessageKey } from '@/i18n/catalogue';
import type { Lang } from './content';

export const BLOCK_SCHEMA = 'whin.email-blocks';
export const BLOCK_TYPES = ['text', 'image', 'button', 'columns', 'product', 'divider', 'social', 'footer'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
/** What the palette offers (the footer is always there and cannot be added twice). */
export const PALETTE: readonly Exclude<BlockType, 'footer'>[] = ['text', 'image', 'button', 'columns', 'product', 'divider', 'social'];
export const COLUMN_BLOCK_TYPES = ['text', 'image', 'button', 'product', 'divider', 'social'] as const;
export type InnerType = (typeof COLUMN_BLOCK_TYPES)[number];
export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp', 'pinterest'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
/** Platform names stay as they are in every language. */
export const NETWORK_NAMES: Record<SocialNetwork, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp', pinterest: 'Pinterest' };
export const CURRENCIES = ['INR', 'AED', 'SAR', 'USD', 'EUR', 'GBP'] as const;
export const LINK_VARIABLES = ['store_link', 'unsubscribe_link', 'preferences_link'] as const;
export const MAX_BLOCKS = 40;

export type Align = 'start' | 'center' | 'end';
export type TextBlock = { id: string; type: 'text'; style: 'heading' | 'body'; text: string; align: Align };
export type ImageBlock = { id: string; type: 'image'; assetId: string | null; url: string | null; alt: string; href: string; size: 'full' | 'half'; align: Align };
export type ButtonBlock = { id: string; type: 'button'; label: string; url: string; colour: string | null; textColour: string | null; align: Align };
export type ProductBlock = { id: string; type: 'product'; name: string; assetId: string | null; imageUrl: string | null; alt: string; price: string; currency: string; url: string; buttonLabel: string };
export type DividerBlock = { id: string; type: 'divider' };
export type SocialBlock = { id: string; type: 'social'; links: { network: SocialNetwork; url: string }[]; align: Align };
export type FooterBlock = { id: string; type: 'footer'; preferences: boolean };
export type InnerBlock = TextBlock | ImageBlock | ButtonBlock | ProductBlock | DividerBlock | SocialBlock;
export type ColumnsBlock = { id: string; type: 'columns'; columns: { blocks: InnerBlock[] }[] };
export type Block = InnerBlock | ColumnsBlock | FooterBlock;
export type EmailDocument = { schema: string; version: number; blocks: Block[] };

export const blockKey = (type: BlockType) => `emailBuilder.block.${type}` as MessageKey;

/** The icon of each block type in the palette and on the canvas. */
export const BLOCK_ICONS = { text: 'text', image: 'view', button: 'forward', columns: 'columns', product: 'items', divider: 'density', social: 'mkt-social', footer: 'building' } as const;

let counter = 0;
/** A new block id, unique on this page (the API makes its own when one is missing or repeated). */
export function newId(): string {
  counter += 1;
  return `b${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A new block with sensible starting values (words in the editing language). */
export function newBlock(type: Exclude<BlockType, 'footer'>, words: { text: string; heading: string; button: string; product: string; view: string }): Block {
  const id = newId();
  switch (type) {
    case 'text':
      return { id, type, style: 'body', text: words.text, align: 'start' };
    case 'image':
      return { id, type, assetId: null, url: null, alt: '', href: '', size: 'full', align: 'center' };
    case 'button':
      return { id, type, label: words.button, url: '{{store_link}}', colour: null, textColour: null, align: 'center' };
    case 'columns':
      return { id, type, columns: [{ blocks: [{ id: newId(), type: 'text', style: 'body', text: words.text, align: 'start' }] }, { blocks: [{ id: newId(), type: 'text', style: 'body', text: words.text, align: 'start' }] }] };
    case 'product':
      return { id, type, name: words.product, assetId: null, imageUrl: null, alt: '', price: '', currency: 'INR', url: '{{store_link}}', buttonLabel: words.view };
    case 'divider':
      return { id, type };
    case 'social':
      return { id, type, links: [{ network: 'instagram', url: '' }], align: 'center' };
  }
}

/** The footer is always the last block: content goes before it. */
export function withFooterLast(blocks: Block[]): Block[] {
  const footer = blocks.find((block): block is FooterBlock => block.type === 'footer') ?? { id: 'footer', type: 'footer', preferences: false };
  return [...blocks.filter((block) => block.type !== 'footer'), footer];
}

/** Puts a block at a position among the content blocks (never after the footer). */
export function insertAt(document: EmailDocument, block: Block, index: number): EmailDocument {
  const content = document.blocks.filter((item) => item.type !== 'footer');
  const at = Math.max(0, Math.min(index, content.length));
  return { ...document, blocks: withFooterLast([...content.slice(0, at), block, ...content.slice(at), ...document.blocks.filter((item) => item.type === 'footer')]) };
}

/** Moves a content block to a new position (the footer never moves). */
export function moveTo(document: EmailDocument, id: string, index: number): EmailDocument {
  const content = document.blocks.filter((item) => item.type !== 'footer');
  const from = content.findIndex((item) => item.id === id);
  if (from === -1) return document;
  const [block] = content.splice(from, 1);
  const at = Math.max(0, Math.min(index > from ? index - 1 : index, content.length));
  content.splice(at, 0, block!);
  return { ...document, blocks: withFooterLast([...content, ...document.blocks.filter((item) => item.type === 'footer')]) };
}

/** Changes the block with this id, wherever it is (inside columns too). */
export function updateBlock(document: EmailDocument, id: string, change: (block: Block) => Block): EmailDocument {
  const visit = (block: Block): Block => {
    if (block.id === id) return change(block);
    if (block.type === 'columns') return { ...block, columns: block.columns.map((column) => ({ blocks: column.blocks.map((child) => visit(child) as InnerBlock) })) };
    return block;
  };
  return { ...document, blocks: document.blocks.map(visit) };
}

/** Removes a block (never the footer). */
export function removeBlock(document: EmailDocument, id: string): EmailDocument {
  const keep = (block: Block) => block.id !== id || block.type === 'footer';
  return {
    ...document,
    blocks: document.blocks.filter(keep).map((block) => (block.type === 'columns' ? { ...block, columns: block.columns.map((column) => ({ blocks: column.blocks.filter(keep) as InnerBlock[] })) } : block)),
  };
}

/** Finds a block by id (inside columns too). */
export function findBlock(document: EmailDocument, id: string | null): Block | null {
  if (!id) return null;
  for (const block of document.blocks) {
    if (block.id === id) return block;
    if (block.type === 'columns') for (const column of block.columns) for (const child of column.blocks) if (child.id === id) return child;
  }
  return null;
}

/** The field path the API uses for a block ("body.blocks.2" or "body.blocks.2.columns.0.blocks.1"). */
export function blockPaths(document: EmailDocument): Map<string, string> {
  const out = new Map<string, string>();
  document.blocks.forEach((block, index) => {
    out.set(block.id, `body.blocks.${index}`);
    if (block.type === 'columns') block.columns.forEach((column, c) => column.blocks.forEach((child, n) => out.set(child.id, `body.blocks.${index}.columns.${c}.blocks.${n}`)));
  });
  return out;
}

/** How many blocks there are, the columns' blocks included. */
export function countBlocks(document: EmailDocument): number {
  return document.blocks.reduce((sum, block) => sum + 1 + (block.type === 'columns' ? block.columns.reduce((n, column) => n + column.blocks.length, 0) : 0), 0);
}

/** A short line about a block for the canvas (its words, without the markup). */
export function blockSummary(block: Block): string {
  const plain = (text: string) => text.replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, '$1').replace(/\*\*|(^|\s)_|_(?=\s|$)/g, '$1').replace(/\s+/g, ' ').trim();
  switch (block.type) {
    case 'text':
      return plain(block.text).slice(0, 120);
    case 'image':
      return block.alt;
    case 'button':
      return block.label;
    case 'product':
      return [block.name, block.price && `${block.currency} ${block.price}`].filter(Boolean).join(' · ');
    case 'social':
      return block.links.map((link) => NETWORK_NAMES[link.network]).join(' · ');
    default:
      return '';
  }
}

/**
 * The text block's markup buttons: wrap the selection (bold **…**, italic _…_, link [label](link))
 * or start the selected lines with "- " / "1. ". Returns the new text and the new selection.
 */
export function applyMarkup(text: string, start: number, end: number, kind: 'bold' | 'italic' | 'link' | 'bullets' | 'numbers', fallback: string): { text: string; start: number; end: number } {
  const selected = text.slice(start, end) || fallback;
  if (kind === 'bold' || kind === 'italic') {
    const mark = kind === 'bold' ? '**' : '_';
    const next = `${text.slice(0, start)}${mark}${selected}${mark}${text.slice(end)}`;
    return { text: next, start: start + mark.length, end: start + mark.length + selected.length };
  }
  if (kind === 'link') {
    const insert = `[${selected}]({{store_link}})`;
    return { text: `${text.slice(0, start)}${insert}${text.slice(end)}`, start: start + 1, end: start + 1 + selected.length };
  }
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = end === start ? text.indexOf('\n', start) : end;
  const stop = lineEnd === -1 ? text.length : lineEnd;
  const lines = text.slice(lineStart, stop).split('\n');
  const marked = lines.map((line, index) => `${kind === 'bullets' ? '- ' : `${index + 1}. `}${line.replace(/^\s*(?:[-•]|\d{1,3}[.)])\s+/, '')}`).join('\n');
  return { text: `${text.slice(0, lineStart)}${marked}${text.slice(stop)}`, start: lineStart, end: lineStart + marked.length };
}

/** The document a new email starts from, in the editing language. */
export function starterDocument(words: { heading: string; text: string; button: string }): EmailDocument {
  return {
    schema: BLOCK_SCHEMA,
    version: 1,
    blocks: [
      { id: newId(), type: 'text', style: 'heading', text: words.heading, align: 'start' },
      { id: newId(), type: 'text', style: 'body', text: words.text, align: 'start' },
      { id: newId(), type: 'button', label: words.button, url: '{{store_link}}', colour: null, textColour: null, align: 'center' },
      { id: 'footer', type: 'footer', preferences: false },
    ],
  };
}

/** A plain-text email (M05-03) turned into blocks: its paragraphs as one text block. */
export function documentFromText(text: string): EmailDocument {
  const clean = text.trim();
  return { schema: BLOCK_SCHEMA, version: 1, blocks: [...(clean ? [{ id: newId(), type: 'text' as const, style: 'body' as const, text: clean, align: 'start' as const }] : []), { id: 'footer', type: 'footer', preferences: false }] };
}

/**
 * The preview HTML for the sandboxed frame: the API's own picture addresses (/v1/assets/…) go
 * through this web app's /api proxy. Nothing else changes (the API escaped everything).
 */
export function previewSource(html: string): string {
  return html.replaceAll('src="/v1/assets/', 'src="/api/v1/assets/');
}

export const directionOf = (language: Lang): 'ltr' | 'rtl' => (language === 'ar' ? 'rtl' : 'ltr');

/** The words a new block starts with, in the email's own language (they are email content). */
export const BLOCK_WORDS: Record<Lang, { heading: string; text: string; button: string; product: string; view: string }> = {
  en: { heading: 'Hello {{first_name|there}}', text: 'Write your message here.', button: 'Shop now', product: 'Product name', view: 'View' },
  ar: { heading: 'مرحبًا {{first_name|بك}}', text: 'اكتب رسالتك هنا.', button: 'تسوّق الآن', product: 'اسم المنتج', view: 'عرض' },
  hi: { heading: 'नमस्ते {{first_name|दोस्त}}', text: 'अपना संदेश यहाँ लिखें।', button: 'अभी खरीदें', product: 'प्रोडक्ट का नाम', view: 'देखें' },
};
