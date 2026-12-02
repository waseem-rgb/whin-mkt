// M05-01, M05-02: Content & assets — the shapes the API returns and small helpers. The contrast
// maths is the same as the API's (apps/api/src/modules/content/brand-kit-rules.ts), so the page
// can check as you type; both are tested on the same known pairs.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type Lang = 'en' | 'ar' | 'hi';
export const LANGS: Lang[] = ['en', 'ar', 'hi'];

// ------------------------------------------------------------ brand kits

export const COLOUR_KEYS = ['primary', 'secondary', 'accent', 'text', 'background', 'buttonText'] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];
export type Colours = Record<ColourKey, string>;
export const LOGO_SLOTS = ['light', 'dark', 'icon'] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];
export const FOOTER_FIELDS = ['senderName', 'address', 'registration', 'unsubscribeLine', 'legal'] as const;
export type FooterField = (typeof FOOTER_FIELDS)[number];
export type Footer = Record<FooterField, string>;
export type BrandKit = { logos: Record<LogoSlot, string | null>; colours: Colours; fonts: { heading: string; body: string }; footers: Partial<Record<Lang, Footer>> };
export type FontInfo = { key: string; family: string; kind: 'web-safe' | 'google'; scripts: ('latin' | 'arabic' | 'devanagari')[]; stack: string };
export type ContrastPair = 'text_background' | 'primary_background' | 'button_text_primary';
export type ContrastLevel = 'aaa' | 'aa' | 'fail';
export type ContrastCheck = { pair: ContrastPair; foreground: string; background: string; size: 'normal' | 'large'; ratio: string; level: ContrastLevel; aa: number; aaa: number; keptReason?: string | null };
export type KitWarning = { code: string; language?: Lang; field?: string; font?: string };
export type LogoView = { id: string; name: string; status: string; url: string } | null;

export type BrandKitView = {
  brand: { id: string; name: string; defaultLanguage: Lang; status: string };
  country: string;
  version: number;
  savedAt: string | null;
  savedBy: string | null;
  sample: boolean;
  kit: BrandKit;
  logos: Record<LogoSlot, LogoView>;
  contrast: ContrastCheck[];
  warnings: KitWarning[];
  footerRules: { unsubscribeRequired: boolean; defaultLanguage: Lang; packLanguages: Lang[] };
  fonts: FontInfo[];
  canEdit: boolean;
  voiceHref: string;
};

export type BrandKitSummary = {
  brandId: string;
  brandName: string;
  brandStatus: string;
  defaultLanguage: Lang;
  version: number;
  savedAt: string | null;
  savedBy: string | null;
  colours: Colours;
  contrastFailing: number;
  contrastKept: number;
  footerLanguages: Lang[];
};

export type KitVersion = {
  version: number;
  savedAt: string;
  savedBy: string;
  note: string;
  restoredFrom: number | null;
  contrastKept: { pair: ContrastPair; ratio: string; reason: string }[];
  changes: { path: string; before: string | null; after: string | null }[];
};

export type BrandKitRendering = {
  brandId: string;
  brandName: string;
  version: number;
  language: Lang;
  direction: 'ltr' | 'rtl';
  logos: Record<LogoSlot, { assetId: string; name: string; url: string; alt: string } | null>;
  colours: Colours;
  fonts: { heading: FontInfo; body: FontInfo };
  footer: (Footer & { language: Lang; fallback: boolean }) | null;
  voice: { configured: boolean; description: string; tone: { formality: string }; href: string };
};

export const UNSUBSCRIBE_PLACEHOLDER = '{{unsubscribe_link}}';

/** "#ABC" → "#aabbcc"; anything that is not a hex colour → null. */
export function normaliseHex(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map((digit) => digit + digit).join('')}`;
  return null;
}

/** WCAG 2.1 relative luminance (sRGB, linearised; 0.2126 R + 0.7152 G + 0.0722 B). */
export function relativeLuminance(hex: string): number {
  const colour = normaliseHex(hex) ?? '#000000';
  const channel = (offset: number) => {
    const c = parseInt(colour.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

export const shownRatio = (ratio: number) => (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2);

const PAIRS: { pair: ContrastPair; foreground: ColourKey; background: ColourKey; size: 'normal' | 'large' }[] = [
  { pair: 'text_background', foreground: 'text', background: 'background', size: 'normal' },
  { pair: 'primary_background', foreground: 'primary', background: 'background', size: 'large' },
  { pair: 'button_text_primary', foreground: 'buttonText', background: 'primary', size: 'normal' },
];
const THRESHOLDS = { normal: { aa: 4.5, aaa: 7 }, large: { aa: 3, aaa: 4.5 } };

export function contrastChecks(colours: Colours): ContrastCheck[] {
  return PAIRS.map((item) => {
    const foreground = normaliseHex(colours[item.foreground]) ?? '#000000';
    const background = normaliseHex(colours[item.background]) ?? '#ffffff';
    const ratio = contrastRatio(foreground, background);
    const limits = THRESHOLDS[item.size];
    return { pair: item.pair, foreground, background, size: item.size, ratio: shownRatio(ratio), level: ratio >= limits.aaa ? 'aaa' : ratio >= limits.aa ? 'aa' : 'fail', ...limits };
  });
}

export const CONTRAST_TONE: Record<ContrastLevel, Tone> = { aaa: 'success', aa: 'success', fail: 'warning' };
export const pairKey = (pair: ContrastPair) => `content.contrast.pair.${pair.replace(/_/g, '-')}` as MessageKey;
export const levelKey = (level: ContrastLevel) => `content.contrast.level.${level}` as MessageKey;

/** "colours.primary" → its words; "footers.ar.address" → "Footer (Arabic) · Address". */
export function changeLabel(t: (key: MessageKey, params?: Record<string, string | number>) => string, path: string): string {
  const [area, a, b] = path.split('.');
  if (area === 'colours') return `${t('content.kit.colours')} · ${t(`content.colour.${a}` as MessageKey)}`;
  if (area === 'logos') return `${t('content.kit.logos')} · ${t(`content.logo.${a}` as MessageKey)}`;
  if (area === 'fonts') return `${t('content.kit.fonts')} · ${t(`content.font.${a}` as MessageKey)}`;
  if (area === 'footers') return `${t('content.kit.footer')} (${t(`content.lang.${a}` as MessageKey)}) · ${t(`content.footer.${b}` as MessageKey)}`;
  return path;
}

// ------------------------------------------------------------ assets

export type AssetKind = 'image' | 'video' | 'document';
export const ASSET_KINDS: AssetKind[] = ['image', 'video', 'document'];
export type AltText = Partial<Record<Lang, string>>;

export type Asset = {
  id: string;
  name: string;
  fileName: string;
  kind: AssetKind;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  colours: string[];
  tags: string[];
  altText: AltText;
  brandId: string | null;
  brandName: string | null;
  folderId: string | null;
  status: 'active' | 'archived';
  sample: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  usageCount: number;
  thumbUrl: string | null;
  canEdit: boolean;
};

export type Rendition = { variant: string; contentType: string; width: number | null; height: number | null; size: number; url: string };
export type Usage = { type: 'brand_kit' | 'campaign' | 'template'; id: string; slot: string; label: string | null; href: string | null };
export type AssetDetail = Asset & { renditions: Rendition[]; usage: Usage[]; canDelete: boolean };
export type Folder = { id: string; parentId: string | null; name: string; assetCount: number; sample?: boolean };
export type AssetList = { items: Asset[]; tags: string[]; canEdit: boolean; canManageFolders: boolean };

export const ASSET_QUERY_KEYS = ['q', 'tag', 'type', 'brand', 'folder', 'status'] as const;
export type AssetQuery = Partial<Record<(typeof ASSET_QUERY_KEYS)[number], string>>;

export function assetQueryString(query: AssetQuery): string {
  const params = new URLSearchParams();
  for (const key of ASSET_QUERY_KEYS) if (query[key]) params.set(key, query[key]!);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** API paths for files go through the web app's /api proxy. */
export const fileUrl = (path: string) => `/api${path}`;

export const kindKey = (kind: AssetKind) => `content.kind.${kind}` as MessageKey;
export const variantKey = (variant: string) => `content.variant.${variant.replace(/_/g, '-')}` as MessageKey;
export const ASSET_TONE: Record<Asset['status'], Tone> = { active: 'success', archived: 'neutral' };

/** 1536 → "1.5 KB"; bytes in the person's digits are not needed (technical sizes). */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Folders as a tree, in name order: [{ folder, depth }] depth first. */
export function folderTree(folders: Folder[]): { folder: Folder; depth: number }[] {
  const children = (parent: string | null) => folders.filter((folder) => folder.parentId === parent).sort((a, b) => a.name.localeCompare(b.name));
  const out: { folder: Folder; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const folder of children(parent)) {
      out.push({ folder, depth });
      if (depth < 20) walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** A folder and everything below it (a folder can never move into these). */
export function descendantsOf(folders: Folder[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && out.has(folder.parentId) && !out.has(folder.id)) {
        out.add(folder.id);
        grew = true;
      }
    }
  }
  return out;
}

export function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export const ACCEPTED_FILES = '.png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.mp4,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf,video/mp4';
