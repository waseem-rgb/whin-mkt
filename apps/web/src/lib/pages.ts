// M08-02 / M08-03: landing pages, custom domains and pop-ups — the shapes the API sends and the
// builders' small helpers. The API checks and renders everything (apps/api/src/modules/pages);
// the screens only edit the block document.

export const PAGE_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];
export const PAGE_TEMPLATES = ['blank', 'offer', 'lead_magnet', 'event', 'launch'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

export const PAGE_BLOCK_TYPES = ['hero', 'text', 'image', 'button', 'columns', 'form', 'features', 'testimonial', 'faq', 'countdown', 'video'] as const;
export const POPUP_BLOCK_TYPES = ['text', 'image', 'button', 'form', 'countdown'] as const;
export const COLUMN_BLOCK_TYPES = ['text', 'image', 'button'] as const;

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
export type BlockType = PageBlock['type'];
export type PageDocument = { schema: string; version: number; seo: { title: string; description: string; ogImageAssetId: string | null }; blocks: PageBlock[] };

export type PageStatus = 'draft' | 'published' | 'unpublished' | 'archived';
export type PageSummary = {
  id: string;
  name: string;
  slug: string;
  language: PageLanguage;
  brand: { id: string; name: string };
  status: PageStatus;
  liveVersion: number | null;
  latestVersion: number;
  draftChanged: boolean;
  url: string;
  views: number;
  conversions: number;
  updatedAt: string;
};
export type PageDetail = PageSummary & {
  draft: PageDocument;
  site: { slug: string; siteKey: string };
  domains: { domain: string; url: string; home: boolean; status: string; sslStatus: string }[];
  versions: { version: number; title: string; publishedAt: string; publishedBy: string; restoredFrom: number | null; live: boolean }[];
  daily: { day: string; views: number; conversions: number }[];
  createdBy: string;
  createdAt: string;
};
export type PagesOptions = {
  brands: { id: string; name: string; defaultLanguage: PageLanguage; siteKey: string | null; siteSlug: string | null }[];
  forms: { id: string; name: string; brandId: string; status: string }[];
  templates: PageTemplate[];
  languages: PageLanguage[];
  country: string;
  origin: string;
};

export type DomainStatus = 'pending' | 'verified' | 'failed';
export type SslStatus = 'none' | 'pending' | 'issued' | 'failed';
export type DomainView = {
  id: string;
  domain: string;
  brand: { id: string; name: string };
  homePage: { id: string; name: string } | null;
  status: DomainStatus;
  records: { type: string; name: string; value: string; status: 'verified' | 'missing' | 'mismatch' | 'unchecked'; found: string[] }[];
  ssl: { status: SslStatus; issuer: string | null; reason: string | null; expiresAt: string | null };
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  url: string;
  mockDns: boolean;
};

export type Trigger = { kind: 'load' | 'time' | 'scroll' | 'exit'; seconds: number; percent: number };
export type UrlRule = { op: 'contains' | 'equals' | 'starts_with'; value: string; exclude: boolean };
export type Caps = { frequency: 'session' | 'day' | 'days' | 'always'; everyDays: number; maxPerVisitor: number | null; stopAfterConversion: boolean };
export type PopupDefinition = {
  variants: { a: PageDocument; b: PageDocument | null };
  ab: { enabled: boolean; split: number };
  trigger: Trigger;
  pages: UrlRule[];
  caps: Caps;
  schedule: { startsAt: string | null; endsAt: string | null };
  position: 'center' | 'bottom';
};
export type PopupStatus = 'off' | 'on' | 'archived';
export type PopupSummary = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  language: PageLanguage;
  status: PopupStatus;
  ab: boolean;
  winner: 'a' | 'b' | null;
  trigger: Trigger['kind'];
  views: number;
  conversions: number;
  updatedAt: string;
};
export type VariantResult = { variant: 'a' | 'b'; views: number; conversions: number; rate: string };
export type PopupDetail = PopupSummary & {
  definition: PopupDefinition;
  results: VariantResult[];
  winnerBy: string | null;
  winnerAt: string | null;
  siteKey: string;
  script: string;
  createdBy: string;
  createdAt: string;
};

export type ImageChoice = { id: string; name: string };

export const PAGE_STATUS_TONE: Record<PageStatus, 'success' | 'warning' | 'neutral' | 'info'> = { draft: 'neutral', published: 'success', unpublished: 'warning', archived: 'neutral' };
export const POPUP_STATUS_TONE: Record<PopupStatus, 'success' | 'neutral'> = { on: 'success', off: 'neutral', archived: 'neutral' };
export const DOMAIN_STATUS_TONE: Record<DomainStatus, 'success' | 'warning' | 'error'> = { verified: 'success', pending: 'warning', failed: 'error' };
export const SSL_STATUS_TONE: Record<SslStatus, 'success' | 'warning' | 'error' | 'neutral'> = { issued: 'success', pending: 'warning', failed: 'error', none: 'neutral' };

export const directionOf = (language: PageLanguage): 'ltr' | 'rtl' => (language === 'ar' ? 'rtl' : 'ltr');

/** A new block id, not used yet on the page. */
export function newBlockId(type: string, taken: string[]): string {
  for (let n = 1; ; n += 1) {
    const id = `${type}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/** Every block id on a page (columns included), so "#id" links and new ids can be checked. */
export function blockIds(blocks: PageBlock[]): string[] {
  return blocks.flatMap((block) => [block.id, ...(block.type === 'columns' ? block.columns.flatMap((column) => column.blocks.map((inner) => inner.id)) : [])]);
}

/** The starting content of a new block (the words come from the page's language). */
export function newBlock(type: BlockType, id: string, words: { heading: string; text: string; button: string }): PageBlock {
  switch (type) {
    case 'hero':
      return { id, type, heading: words.heading, text: words.text, buttonLabel: '', buttonUrl: '', assetId: null, alt: '', layout: 'centered' };
    case 'text':
      return { id, type, style: 'body', text: words.text, align: 'start' };
    case 'image':
      return { id, type, assetId: null, alt: '', href: '', size: 'full', align: 'center' };
    case 'button':
      return { id, type, label: words.button, url: 'https://', variant: 'primary', align: 'center' };
    case 'columns':
      return {
        id,
        type,
        columns: [
          { blocks: [{ id: `${id}-a`, type: 'text', style: 'body', text: words.text, align: 'start' }] },
          { blocks: [{ id: `${id}-b`, type: 'text', style: 'body', text: words.text, align: 'start' }] },
        ],
      };
    case 'form':
      return { id, type, formId: null, heading: words.heading };
    case 'features':
      return { id, type, heading: words.heading, items: [{ title: words.heading, text: words.text }] };
    case 'testimonial':
      return { id, type, quote: words.text, name: '', role: '', assetId: null };
    case 'faq':
      return { id, type, heading: words.heading, items: [{ question: words.heading, answer: words.text }] };
    case 'countdown':
      return { id, type, heading: words.heading, endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16) + ':00.000Z', endedText: '' };
    case 'video':
      return { id, type, url: '', title: words.heading };
    case 'footer':
      return { id, type, showNotice: true };
  }
}

/** The words new blocks start with, in the page's language (they are page content, not app text). */
export const BLOCK_WORDS: Record<PageLanguage, { heading: string; text: string; button: string }> = {
  en: { heading: 'Your heading', text: 'Write your text here.', button: 'Find out more' },
  ar: { heading: 'العنوان', text: 'اكتب النص هنا.', button: 'اعرف المزيد' },
  hi: { heading: 'आपका शीर्षक', text: 'अपना टेक्स्ट यहाँ लिखें।', button: 'और जानें' },
};

/** "2026-12-20T18:30:00.000Z" ⇄ the value of a datetime-local field (in UTC, labelled as such). */
export const toLocalInput = (iso: string | null): string => (iso ? iso.slice(0, 16) : '');
export const fromLocalInput = (value: string): string | null => (value ? `${value}:00.000Z` : null);

/** Conversion rate to one decimal, from whole numbers. */
export function rateOf(conversions: number, views: number): string {
  if (!views) return '0.0';
  return (Math.round((conversions * 1000) / views) / 10).toFixed(1);
}
