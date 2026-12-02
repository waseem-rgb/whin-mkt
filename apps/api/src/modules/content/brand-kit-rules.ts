// M05-01: the pure rules of a brand kit — its shape, the WCAG 2.1 contrast check on its colours,
// the allowed fonts, the email footer and legal text per language, and the difference between two
// versions. No database here (brand-kits.service.ts uses these; the web app has a copy of the
// contrast maths in apps/web/src/lib/content.ts, tested on the same known pairs).
import type { FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';

// No value imports here: the seed script (plain Node) loads this file directly.
const LANGUAGES: readonly Language[] = ['en', 'ar', 'hi'];

// ------------------------------------------------------------ colours and contrast

export const COLOUR_KEYS = ['primary', 'secondary', 'accent', 'text', 'background', 'buttonText'] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];
export type Colours = Record<ColourKey, string>;

/** "#1A2b3c" or "#abc" → "#1a2b3c"; anything else → null. */
export function normaliseHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map((digit) => digit + digit).join('')}`;
  return null;
}

/**
 * WCAG 2.1 relative luminance of an sRGB colour: each channel c = value/255 is linearised
 * (c ≤ 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4 — WCAG 2.1 prints 0.03928, which gives the same
 * result for every 8-bit value), then L = 0.2126 R + 0.7152 G + 0.0722 B.
 */
export function relativeLuminance(hex: string): number {
  const colour = normaliseHex(hex);
  if (!colour) throw new Error(`Not a colour: ${hex}`);
  const channel = (offset: number) => {
    const c = parseInt(colour.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2.1 contrast ratio (L1 + 0.05) / (L2 + 0.05), L1 the lighter: from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The ratio as shown: cut (never rounded up) to two decimals, so 4.497 shows as 4.49, not 4.50. */
export function shownRatio(ratio: number): string {
  return (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2);
}

/**
 * The pairs checked. Body text is "normal text" (AA 4.5, AAA 7). Primary on the background is used
 * for headings, links in large type and buttons' shapes, so it is "large text / interface" (AA 3,
 * AAA 4.5). Button text sits on the primary colour as normal text (AA 4.5, AAA 7).
 */
export const CONTRAST_PAIRS = [
  { pair: 'text_background', foreground: 'text', background: 'background', size: 'normal' },
  { pair: 'primary_background', foreground: 'primary', background: 'background', size: 'large' },
  { pair: 'button_text_primary', foreground: 'buttonText', background: 'primary', size: 'normal' },
] as const;
export type ContrastPair = (typeof CONTRAST_PAIRS)[number]['pair'];
export const CONTRAST_PAIR_KEYS = CONTRAST_PAIRS.map((item) => item.pair) as ContrastPair[];

export const THRESHOLDS = { normal: { aa: 4.5, aaa: 7 }, large: { aa: 3, aaa: 4.5 } } as const;
export type ContrastLevel = 'aaa' | 'aa' | 'fail';
export type ContrastResult = { pair: ContrastPair; foreground: string; background: string; size: 'normal' | 'large'; ratio: string; level: ContrastLevel; aa: number; aaa: number };

export function contrastChecks(colours: Colours): ContrastResult[] {
  return CONTRAST_PAIRS.map((item) => {
    const ratio = contrastRatio(colours[item.foreground], colours[item.background]);
    const limits = THRESHOLDS[item.size];
    const level: ContrastLevel = ratio >= limits.aaa ? 'aaa' : ratio >= limits.aa ? 'aa' : 'fail';
    return { pair: item.pair, foreground: colours[item.foreground], background: colours[item.background], size: item.size, ratio: shownRatio(ratio), level, aa: limits.aa, aaa: limits.aaa };
  });
}

// ------------------------------------------------------------ fonts

export type FontScript = 'latin' | 'arabic' | 'devanagari';
export type FontInfo = { key: string; family: string; kind: 'web-safe' | 'google'; scripts: FontScript[]; stack: string };

/**
 * The fonts a kit may name (WD-34). Web-safe fonts are on almost every device; Google fonts are
 * named for emails and landing pages (loaded there, never by this app: its Content-Security-Policy
 * allows fonts only from itself). Every font has a fallback stack that covers its scripts.
 */
export const FONTS: readonly FontInfo[] = [
  { key: 'system', family: 'System font', kind: 'web-safe', scripts: ['latin', 'arabic', 'devanagari'], stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', Tahoma, Arial, sans-serif" },
  { key: 'arial', family: 'Arial', kind: 'web-safe', scripts: ['latin', 'arabic'], stack: "Arial, 'Helvetica Neue', Helvetica, sans-serif" },
  { key: 'helvetica', family: 'Helvetica', kind: 'web-safe', scripts: ['latin'], stack: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  { key: 'tahoma', family: 'Tahoma', kind: 'web-safe', scripts: ['latin', 'arabic'], stack: 'Tahoma, Verdana, Segoe, sans-serif' },
  { key: 'verdana', family: 'Verdana', kind: 'web-safe', scripts: ['latin'], stack: 'Verdana, Geneva, sans-serif' },
  { key: 'georgia', family: 'Georgia', kind: 'web-safe', scripts: ['latin'], stack: "Georgia, 'Times New Roman', Times, serif" },
  { key: 'times', family: 'Times New Roman', kind: 'web-safe', scripts: ['latin', 'arabic'], stack: "'Times New Roman', Times, serif" },
  { key: 'trebuchet', family: 'Trebuchet MS', kind: 'web-safe', scripts: ['latin'], stack: "'Trebuchet MS', Helvetica, sans-serif" },
  { key: 'inter', family: 'Inter', kind: 'google', scripts: ['latin'], stack: "Inter, system-ui, 'Segoe UI', Arial, sans-serif" },
  { key: 'roboto', family: 'Roboto', kind: 'google', scripts: ['latin'], stack: "Roboto, 'Helvetica Neue', Arial, sans-serif" },
  { key: 'open-sans', family: 'Open Sans', kind: 'google', scripts: ['latin'], stack: "'Open Sans', 'Segoe UI', Arial, sans-serif" },
  { key: 'lato', family: 'Lato', kind: 'google', scripts: ['latin'], stack: "Lato, 'Helvetica Neue', Arial, sans-serif" },
  { key: 'poppins', family: 'Poppins', kind: 'google', scripts: ['latin', 'devanagari'], stack: "Poppins, 'Noto Sans Devanagari', Arial, sans-serif" },
  { key: 'playfair', family: 'Playfair Display', kind: 'google', scripts: ['latin'], stack: "'Playfair Display', Georgia, serif" },
  { key: 'noto-sans', family: 'Noto Sans', kind: 'google', scripts: ['latin'], stack: "'Noto Sans', Arial, sans-serif" },
  { key: 'noto-sans-arabic', family: 'Noto Sans Arabic', kind: 'google', scripts: ['arabic', 'latin'], stack: "'Noto Sans Arabic', Tahoma, Arial, sans-serif" },
  { key: 'noto-naskh-arabic', family: 'Noto Naskh Arabic', kind: 'google', scripts: ['arabic', 'latin'], stack: "'Noto Naskh Arabic', 'Times New Roman', serif" },
  { key: 'cairo', family: 'Cairo', kind: 'google', scripts: ['arabic', 'latin'], stack: 'Cairo, Tahoma, Arial, sans-serif' },
  { key: 'tajawal', family: 'Tajawal', kind: 'google', scripts: ['arabic', 'latin'], stack: 'Tajawal, Tahoma, Arial, sans-serif' },
  { key: 'noto-sans-devanagari', family: 'Noto Sans Devanagari', kind: 'google', scripts: ['devanagari', 'latin'], stack: "'Noto Sans Devanagari', 'Nirmala UI', Mangal, Arial, sans-serif" },
  { key: 'mukta', family: 'Mukta', kind: 'google', scripts: ['devanagari', 'latin'], stack: "Mukta, 'Noto Sans Devanagari', 'Nirmala UI', Arial, sans-serif" },
  { key: 'hind', family: 'Hind', kind: 'google', scripts: ['devanagari', 'latin'], stack: "Hind, 'Noto Sans Devanagari', 'Nirmala UI', Arial, sans-serif" },
];
export const fontByKey = (key: string) => FONTS.find((font) => font.key === key);
export const SCRIPT_OF: Record<Language, FontScript> = { en: 'latin', ar: 'arabic', hi: 'devanagari' };

// ------------------------------------------------------------ footers

export const FOOTER_FIELDS = ['senderName', 'address', 'registration', 'unsubscribeLine', 'legal'] as const;
export type FooterField = (typeof FOOTER_FIELDS)[number];
export type Footer = Record<FooterField, string>;
const FOOTER_MAX: Record<FooterField, number> = { senderName: 120, address: 300, registration: 120, unsubscribeLine: 300, legal: 1000 };
/** The only placeholders a footer may hold; the email sender fills them in (M06). */
export const UNSUBSCRIBE_PLACEHOLDER = '{{unsubscribe_link}}';
export const FOOTER_PLACEHOLDERS = [UNSUBSCRIBE_PLACEHOLDER, '{{preferences_link}}'];

// ------------------------------------------------------------ the kit

export const LOGO_SLOTS = ['light', 'dark', 'icon'] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];

export type BrandKit = {
  logos: Record<LogoSlot, string | null>;
  colours: Colours;
  fonts: { heading: string; body: string };
  footers: Partial<Record<Language, Footer>>;
};

/** A brand with no saved kit yet starts from this (version 0, not saved). */
export const DEFAULT_KIT: BrandKit = {
  logos: { light: null, dark: null, icon: null },
  colours: { primary: '#1d4ed8', secondary: '#0f766e', accent: '#f59e0b', text: '#111827', background: '#ffffff', buttonText: '#ffffff' },
  fonts: { heading: 'system', body: 'system' },
  footers: {},
};

/** What the footer rules need from the country pack and the brand. */
export type FooterRules = { unsubscribeRequired: boolean; defaultLanguage: Language; packLanguages: Language[] };

export type KitWarning = { code: 'footer_language_missing' | 'registration_missing' | 'font_script_missing' | 'logo_dropped'; language?: Language; field?: string; font?: string };

/**
 * A kit from the request body → the cleaned kit, or the field problems. Logos are only checked for
 * shape here (the service checks the assets).
 */
export function parseKit(body: unknown, rules: FooterRules): { kit: BrandKit; problems: FieldProblem[]; warnings: KitWarning[] } {
  const problems: FieldProblem[] = [];
  const warnings: KitWarning[] = [];
  const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const object = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const logosIn = object(input.logos);
  const logos = {} as BrandKit['logos'];
  for (const slot of LOGO_SLOTS) {
    const value = logosIn[slot];
    if (value === null || value === undefined || value === '') logos[slot] = null;
    else if (typeof value === 'string' && UUID.test(value)) logos[slot] = value.toLowerCase();
    else {
      logos[slot] = null;
      problems.push({ field: `logos.${slot}`, code: 'field_invalid' });
    }
  }

  const coloursIn = object(input.colours);
  const colours = {} as Colours;
  for (const key of COLOUR_KEYS) {
    const value = normaliseHex(coloursIn[key]);
    if (!value) {
      problems.push({ field: `colours.${key}`, code: coloursIn[key] === undefined || coloursIn[key] === '' ? 'field_required' : 'brand_kit_colour_invalid' });
      colours[key] = DEFAULT_KIT.colours[key];
    } else colours[key] = value;
  }

  const fontsIn = object(input.fonts);
  const fonts = { heading: 'system', body: 'system' };
  for (const key of ['heading', 'body'] as const) {
    const value = fontsIn[key];
    if (typeof value === 'string' && fontByKey(value)) fonts[key] = value;
    else problems.push({ field: `fonts.${key}`, code: value ? 'field_invalid' : 'field_required' });
  }

  const footersIn = object(input.footers);
  const footers: BrandKit['footers'] = {};
  for (const key of Object.keys(footersIn)) if (!(LANGUAGES as readonly string[]).includes(key)) problems.push({ field: `footers.${key}`, code: 'field_invalid' });
  for (const language of LANGUAGES) {
    const raw = object(footersIn[language]);
    const footer = {} as Footer;
    for (const field of FOOTER_FIELDS) {
      const value = raw[field];
      footer[field] = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
      if (value !== undefined && typeof value !== 'string') problems.push({ field: `footers.${language}.${field}`, code: 'field_invalid' });
    }
    const filled = FOOTER_FIELDS.some((field) => footer[field]);
    if (!filled) {
      if (language === rules.defaultLanguage) problems.push({ field: `footers.${language}.senderName`, code: 'brand_kit_footer_default_language' });
      else if (rules.packLanguages.includes(language)) warnings.push({ code: 'footer_language_missing', language });
      continue;
    }
    const problem = (field: FooterField, code: FieldProblem['code']) => problems.push({ field: `footers.${language}.${field}`, code });
    for (const field of FOOTER_FIELDS) {
      const text = footer[field];
      if (text.length > FOOTER_MAX[field]) problem(field, 'field_too_long');
      // Plain text only: no HTML, and no placeholders but the allowed ones.
      else if (/[<>]/.test(text) || (text.match(/\{\{[^}]*\}\}/g) ?? []).some((placeholder) => !FOOTER_PLACEHOLDERS.includes(placeholder)) || /\{\{(?![^}]*\}\})/.test(text)) problem(field, 'brand_kit_footer_text');
    }
    if (!footer.senderName) problem('senderName', 'field_required');
    if (!footer.address) problem('address', 'field_required');
    // The country pack's rule (unsubscribe-link on promotional email): the line must keep the link.
    if (rules.unsubscribeRequired && !footer.unsubscribeLine.includes(UNSUBSCRIBE_PLACEHOLDER)) problem('unsubscribeLine', 'brand_kit_unsubscribe_missing');
    if (!footer.registration) warnings.push({ code: 'registration_missing', language, field: 'registration' });
    footers[language] = footer;
  }

  // Fonts that cannot show a footer's script fall back to the stack: said, not refused.
  for (const language of Object.keys(footers) as Language[]) {
    for (const key of ['heading', 'body'] as const) {
      const font = fontByKey(fonts[key]);
      if (font && !font.scripts.includes(SCRIPT_OF[language])) warnings.push({ code: 'font_script_missing', language, field: `fonts.${key}`, font: font.family });
    }
  }
  return { kit: { logos, colours, fonts, footers }, problems, warnings };
}

/** The pairs below AA that need "keep anyway" with a reason: [{ pair, reason }] → cleaned. */
export function parseKept(value: unknown): { kept: Map<ContrastPair, string>; problems: FieldProblem[] } {
  const kept = new Map<ContrastPair, string>();
  const problems: FieldProblem[] = [];
  if (value === undefined || value === null) return { kept, problems };
  if (!Array.isArray(value) || value.length > CONTRAST_PAIRS.length) return { kept, problems: [{ field: 'contrastKeep', code: 'field_invalid' }] };
  value.forEach((item, index) => {
    const entry = (item ?? {}) as { pair?: unknown; reason?: unknown };
    if (!CONTRAST_PAIR_KEYS.includes(entry.pair as ContrastPair)) return problems.push({ field: `contrastKeep.${index}.pair`, code: 'field_invalid' });
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
    if (reason.length < 5) return problems.push({ field: `contrastKeep.${index}.reason`, code: 'brand_kit_reason_required' });
    if (reason.length > 300) return problems.push({ field: `contrastKeep.${index}.reason`, code: 'field_too_long' });
    kept.set(entry.pair as ContrastPair, reason);
  });
  return { kept, problems };
}

// ------------------------------------------------------------ versions

/** Every leaf of a kit as "path" → value ("colours.primary" → "#1d4ed8"). */
export function flatten(value: unknown, prefix = ''): Record<string, string | null> {
  if (value === null || value === undefined) return prefix ? { [prefix]: null } : {};
  if (typeof value !== 'object') return { [prefix]: String(value) };
  const out: Record<string, string | null> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) Object.assign(out, flatten(child, prefix ? `${prefix}.${key}` : key));
  return out;
}

export type KitChange = { path: string; before: string | null; after: string | null };

/** What changed from one version to the next (empty values count as missing). */
export function kitDiff(before: BrandKit | null, after: BrandKit): KitChange[] {
  const a = before ? flatten(before) : {};
  const b = flatten(after);
  const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  const empty = (value: string | null | undefined) => (value === undefined || value === null || value === '' ? null : value);
  return paths.filter((path) => empty(a[path]) !== empty(b[path])).map((path) => ({ path, before: empty(a[path]), after: empty(b[path]) }));
}
