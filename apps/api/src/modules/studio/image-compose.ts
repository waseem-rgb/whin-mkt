// M23-03: what the studio does to every image itself, whatever the provider: the ad formats, the
// edits (crop to an aspect, rotate, brightness and contrast, background colour), the overlay text,
// the logo, the burned-in "AI-generated" mark, and the brand checker (brand colours, logo, overlay
// text checks and contrast against the pixels behind it, minimum size). Uses sharp; no network.
import sharp, { type OverlayOptions } from 'sharp';
import { MAX_PIXELS } from '../content/asset-rules.js';
import { contrastRatio, normaliseHex } from '../content/brand-kit-rules.js';

export const ASPECTS = { square: [1080, 1080], portrait: [1080, 1350], story: [1080, 1920], landscape: [1200, 628], wide: [1280, 720] } as const;
export type Aspect = keyof typeof ASPECTS;
export const ASPECT_KEYS = Object.keys(ASPECTS) as Aspect[];

/** The 12 ad formats, exact in pixels. */
export const AD_FORMATS = {
  meta_square: [1080, 1080],
  meta_portrait: [1080, 1350],
  story: [1080, 1920],
  display_300x250: [300, 250],
  display_336x280: [336, 280],
  display_728x90: [728, 90],
  display_300x600: [300, 600],
  display_320x50: [320, 50],
  display_160x600: [160, 600],
  landscape: [1200, 628],
  youtube_thumbnail: [1280, 720],
  linkedin: [1200, 627],
} as const;
export type AdFormat = keyof typeof AD_FORMATS;
export const AD_FORMAT_KEYS = Object.keys(AD_FORMATS) as AdFormat[];

export const STYLES = ['photo', 'illustration', 'flat', '3d', 'minimal'] as const;
export const POSITIONS = ['top', 'center', 'bottom'] as const;
export const LOGO_POSITIONS = ['none', 'top_start', 'top_end', 'bottom_start', 'bottom_end'] as const;
export type Position = (typeof POSITIONS)[number];
export type LogoPosition = (typeof LOGO_POSITIONS)[number];

export const AI_MARK_TEXT = 'AI-generated';
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
/**
 * Every studio decode (provider output, library pictures, logos, our own files): the same pixel cap
 * as the asset library (content/asset-rules.ts) and broken files refused, so a small file that
 * unpacks to a huge picture is never decoded (M23 review fix).
 */
export const SHARP_INPUT = { limitInputPixels: MAX_PIXELS, failOn: 'error' } as const;

export type Overlay = { text: string; position: Position; colour: string | null };
export type Layers = { overlay: Overlay | null; logo: { data: Buffer; position: LogoPosition } | null; aiMark: boolean; direction: 'ltr' | 'rtl' };

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/** The base edits, in order: crop to an aspect, rotate, brightness/contrast, background colour. */
export async function applyEdits(
  image: Buffer,
  edits: { aspect?: Aspect | null; rotate?: 0 | 90 | 180 | 270; brightness?: number; contrast?: number; background?: string | null },
): Promise<Buffer> {
  let pipeline = sharp(image, SHARP_INPUT).rotate(edits.rotate ?? 0);
  if (edits.background) pipeline = pipeline.flatten({ background: edits.background });
  if (edits.brightness && edits.brightness !== 1) pipeline = pipeline.modulate({ brightness: edits.brightness });
  if (edits.contrast && edits.contrast !== 1) pipeline = pipeline.linear(edits.contrast, Math.round(128 * (1 - edits.contrast)));
  let out = await pipeline.png().toBuffer();
  if (edits.aspect) {
    const [w, h] = ASPECTS[edits.aspect];
    out = await sharp(out, SHARP_INPUT).resize(w, h, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
  }
  return out;
}

/** Lines of at most `max` characters (words kept whole). */
function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

/** Where overlay text sits (a band of the picture), in pixels. */
export function overlayBox(width: number, height: number, position: Position): { top: number; height: number } {
  const band = Math.round(height * 0.3);
  const top = position === 'top' ? Math.round(height * 0.04) : position === 'center' ? Math.round((height - band) / 2) : height - band - Math.round(height * 0.1);
  return { top, height: band };
}

/** The mean colour of a region, as #rrggbb. */
export async function meanColour(image: Buffer, region: { left: number; top: number; width: number; height: number }): Promise<string> {
  const stats = await sharp(image, SHARP_INPUT).extract(region).removeAlpha().stats();
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(stats.channels[0]!.mean)}${hex(stats.channels[1]!.mean)}${hex(stats.channels[2]!.mean)}`;
}

/** The text colour with the most contrast on a background: the given one, or black or white. */
export function textColourFor(background: string, wanted: string | null): string {
  if (wanted) return wanted;
  return contrastRatio('#ffffff', background) >= contrastRatio('#111111', background) ? '#ffffff' : '#111111';
}

/** Overlay text, logo and the AI mark on the picture (PNG out). */
export async function compose(base: Buffer, layers: Layers): Promise<{ data: Buffer; width: number; height: number; overlayContrast: number | null }> {
  const meta = await sharp(base, SHARP_INPUT).metadata();
  const width = meta.width ?? 1;
  const height = meta.height ?? 1;
  const svgs: string[] = [];
  let overlayContrast: number | null = null;
  if (layers.overlay?.text) {
    const box = overlayBox(width, height, layers.overlay.position);
    const behind = await meanColour(base, { left: 0, top: Math.max(0, box.top), width, height: Math.max(1, Math.min(box.height, height - box.top)) });
    const colour = textColourFor(behind, layers.overlay.colour);
    overlayContrast = contrastRatio(colour, behind);
    const wide = width / height > 3;
    const size = Math.max(10, Math.round(Math.min(width * (wide ? 0.035 : 0.07), box.height / 2.5)));
    const lines = wrap(layers.overlay.text, Math.max(8, Math.round(width / (size * 0.55))));
    const anchor = 'middle';
    const tspans = lines.map((line, i) => `<tspan x="${width / 2}" dy="${i === 0 ? 0 : size * 1.2}">${escapeXml(line)}</tspan>`).join('');
    const y = box.top + box.height / 2 - ((lines.length - 1) * size * 1.2) / 2 + size / 3;
    svgs.push(`<text x="${width / 2}" y="${y}" font-family="sans-serif" font-weight="700" font-size="${size}" fill="${colour}" text-anchor="${anchor}" direction="${layers.direction}">${tspans}</text>`);
  }
  const composites: OverlayOptions[] = [];
  if (layers.logo && layers.logo.position !== 'none') {
    const side = Math.max(16, Math.round(Math.min(width, height) * 0.16));
    const logo = await sharp(layers.logo.data, SHARP_INPUT).resize(side, side, { fit: 'inside' }).png().toBuffer();
    const info = await sharp(logo, SHARP_INPUT).metadata();
    const margin = Math.round(Math.min(width, height) * 0.04);
    const start = layers.direction === 'rtl' ? 'end' : 'start';
    const [vertical, sideName] = layers.logo.position.split('_') as ['top' | 'bottom', 'start' | 'end'];
    const left = sideName === start ? margin : width - (info.width ?? side) - margin;
    const top = vertical === 'top' ? margin : height - (info.height ?? side) - margin;
    composites.push({ input: logo, left: Math.max(0, left), top: Math.max(0, top) });
  }
  if (layers.aiMark) svgs.push(aiMarkSvg(width, height));
  if (svgs.length) composites.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svgs.join('')}</svg>`), left: 0, top: 0 });
  const data = await sharp(base, SHARP_INPUT).composite(composites).png({ compressionLevel: 9 }).toBuffer();
  return { data, width, height, overlayContrast };
}

/** The visible AI mark: a dark pill with white text in the bottom corner, sized to the picture. */
function aiMarkSvg(width: number, height: number): string {
  const size = Math.max(9, Math.round(Math.min(width, height) * 0.035));
  const pad = Math.round(size * 0.4);
  const w = Math.round(size * 0.62 * AI_MARK_TEXT.length + pad * 2);
  const h = size + pad * 2;
  const x = width - w - pad;
  const y = height - h - pad;
  return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="#000000" fill-opacity="0.8"/><text x="${x + w / 2}" y="${y + h / 2 + size / 3}" font-family="sans-serif" font-size="${size}" fill="#ffffff" text-anchor="middle">${AI_MARK_TEXT}</text></g>`;
}

/** Resize to an ad format (cover, the interesting part kept). */
export async function toFormat(base: Buffer, format: AdFormat): Promise<Buffer> {
  const [w, h] = AD_FORMATS[format];
  return sharp(base, SHARP_INPUT).resize(w, h, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
}

// ------------------------------------------------------------------ the brand checker

export type MediaReason = { code: string; severity: 'block' | 'warn'; term?: string; params?: Record<string, string | number> };
export type MediaChecks = { status: 'pass' | 'warn' | 'block'; reasons: MediaReason[]; colourShare: number; contrast: string | null; aiMark: boolean };

/** Share of pixels (0..1) near one of the brand colours. */
export async function brandColourShare(image: Buffer, colours: string[]): Promise<number> {
  const targets = colours.map((hex) => normaliseHex(hex)).filter((hex): hex is string => Boolean(hex)).map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  if (!targets.length) return 0;
  const { data } = await sharp(image, SHARP_INPUT).resize(48, 48, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let near = 0;
  for (let i = 0; i < data.length; i += 3) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
    if (targets.some(([tr, tg, tb]) => (r - tr!) ** 2 + (g - tg!) ** 2 + (b - tb!) ** 2 <= 70 ** 2)) near += 1;
  }
  return near / (data.length / 3);
}

export const MIN_COLOUR_SHARE = 0.1;
export const AA_NORMAL = 4.5;
export const AA_LARGE = 3;

/** Pass, Warn or Block with reasons. `textReasons` are the overlay's brand text checks. */
export function judge(input: { colourShare: number; kitHasLogo: boolean; logoPlaced: boolean; overlayContrast: number | null; largeText: boolean; textReasons: MediaReason[]; aiMark: boolean; sourceSmall: boolean }): MediaChecks {
  const reasons: MediaReason[] = [...input.textReasons];
  if (input.colourShare < MIN_COLOUR_SHARE) reasons.push({ code: 'brand_colours_low', severity: 'warn', params: { share: Math.round(input.colourShare * 100) } });
  if (input.kitHasLogo && !input.logoPlaced) reasons.push({ code: 'logo_missing', severity: 'warn' });
  if (input.overlayContrast !== null && input.overlayContrast < (input.largeText ? AA_LARGE : AA_NORMAL)) reasons.push({ code: 'overlay_contrast_low', severity: 'block', params: { ratio: input.overlayContrast.toFixed(2), needed: input.largeText ? AA_LARGE : AA_NORMAL } });
  if (input.sourceSmall) reasons.push({ code: 'too_small', severity: 'warn' });
  const status = reasons.some((reason) => reason.severity === 'block') ? 'block' : reasons.length ? 'warn' : 'pass';
  return { status, reasons, colourShare: Math.round(input.colourShare * 100) / 100, contrast: input.overlayContrast === null ? null : input.overlayContrast.toFixed(2), aiMark: input.aiMark };
}
