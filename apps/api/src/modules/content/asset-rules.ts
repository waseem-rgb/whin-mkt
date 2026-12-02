// M05-02: pure rules for the asset library — what a file really is (its first bytes, never its
// name), size limits, the SVG safety check (WD-33), location data in videos, tags, and the channel
// presets renditions are made for.
import sharp, { type Metadata, type Sharp } from 'sharp';

export type AssetKind = 'image' | 'video' | 'document';
export type AssetType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/svg+xml' | 'application/pdf' | 'video/mp4';
export const ASSET_KINDS: readonly AssetKind[] = ['image', 'video', 'document'];

const MB = 1024 * 1024;
/** Most bytes per type: images and PDFs 10 MB, SVG 1 MB, MP4 videos 15 MB. */
export const SIZE_LIMITS: Record<AssetType, number> = {
  'image/png': 10 * MB,
  'image/jpeg': 10 * MB,
  'image/webp': 10 * MB,
  'image/gif': 10 * MB,
  'image/svg+xml': 1 * MB,
  'application/pdf': 10 * MB,
  'video/mp4': 15 * MB,
};
export const MAX_UPLOAD_BYTES = Math.max(...Object.values(SIZE_LIMITS));
/** Images bigger than this many pixels are refused (a small file can unpack to a huge image). */
export const MAX_PIXELS = 40_000_000;

export function kindOf(type: AssetType): AssetKind {
  return type === 'application/pdf' ? 'document' : type === 'video/mp4' ? 'video' : 'image';
}

/** MP4 brands accepted ("ftyp"); QuickTime (.mov) and HEIF images are not MP4 videos. */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4VP', 'dash', 'mmp4', 'MSNV']);

/** The file's type from its first bytes, or null when it is none of the accepted ones. */
export function detectType(data: Buffer): AssetType | null {
  if (data.length < 4) return null;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  const head = data.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  if (head.slice(4, 8) === 'ftyp' && MP4_BRANDS.has(head.slice(8, 12))) return 'video/mp4';
  if (looksLikeSvg(data)) return 'image/svg+xml';
  return null;
}

function looksLikeSvg(data: Buffer): boolean {
  if (data.length > SIZE_LIMITS['image/svg+xml'] * 2) return false;
  const text = data.toString('utf8');
  // Must be valid UTF-8 text.
  if (text.includes('�') || Buffer.byteLength(text, 'utf8') !== data.length) return false;
  const start = text.replace(/^﻿/, '').trimStart();
  if (!/^(<\?xml[\s>]|<svg[\s>]|<!--)/i.test(start)) return false;
  return /<svg[\s>]/i.test(start);
}

/**
 * WD-33: an SVG is accepted only when it can do nothing but draw. Refused: scripts, event
 * handlers, javascript: links, foreignObject (HTML inside), DOCTYPE/ENTITY (entity tricks),
 * style sheets, links or url() to anything outside the file (only "#id" and embedded raster
 * images), embedded frames and media, and animations that change links. Returns the first reason,
 * or null when it is safe.
 */
export function svgProblem(text: string): string | null {
  const checks: [RegExp, string][] = [
    [/<script[\s>/]/i, 'script'],
    [/\son[a-z]+\s*=/i, 'event_handler'],
    [/javascript\s*:/i, 'javascript_link'],
    [/<foreignObject[\s>/]/i, 'foreign_object'],
    [/<!DOCTYPE|<!ENTITY/i, 'doctype'],
    [/<\?xml-stylesheet/i, 'stylesheet'],
    [/@import/i, 'stylesheet'],
    [/<(iframe|embed|object|audio|video|link|meta|base)[\s>/]/i, 'embedded_content'],
    [/<(set|animate)\b[^>]*attributeName\s*=\s*["']?(xlink:)?href/i, 'animated_link'],
  ];
  for (const [pattern, reason] of checks) if (pattern.test(text)) return reason;
  // Every href / xlink:href / src points inside the file or is an embedded raster image.
  for (const match of text.matchAll(/(?:xlink:href|href|src)\s*=\s*(["'])(.*?)\1/gis)) {
    const value = match[2]!.trim();
    if (!(value.startsWith('#') || /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]*$/i.test(value))) return 'external_reference';
  }
  // Unquoted links are refused outright.
  if (/(?:xlink:href|href|src)\s*=\s*[^"'\s>]/i.test(text)) return 'external_reference';
  for (const match of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) if (!match[2]!.trim().startsWith('#')) return 'external_reference';
  return null;
}

/** <metadata> blocks (author, editing tool, sometimes places) are removed from a kept SVG. */
export function withoutSvgMetadata(text: string): string {
  return text.replace(/<metadata[\s>][\s\S]*?<\/metadata>/gi, '').replace(/<metadata\s*\/>/gi, '');
}

/**
 * WD-33: phones store where a video was recorded ("©xyz" in Apple files, "loci" in 3GPP). We
 * cannot remove it without re-encoding the video, so such a video is refused.
 */
export function videoHasLocation(data: Buffer): boolean {
  return data.includes(Buffer.from([0xa9, 0x78, 0x79, 0x7a])) || data.includes(Buffer.from('loci', 'latin1'));
}

/** Tags: lower case, words joined by "-", 1–30 characters, at most 20, no repeats. */
export function cleanTags(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const tag = item.trim().toLocaleLowerCase().replace(/[\s_]+/g, '-');
    if (!tag) continue;
    if (tag.length > 30 || /[<>"'`,]/.test(tag)) return null;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

/** A safe file name: no folders, no control characters, at most 255 characters. */
export function cleanFileName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, 255);
}

/** The Content-Disposition file name: ASCII only (the full name goes in filename*). */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
  const ascii = fileName.replace(/[^\w.\- ]/g, '_').slice(0, 150) || 'file';
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

// ------------------------------------------------------------ renditions

/**
 * The channel presets (M05-02): each image gets one rendition per preset, the original is kept.
 * "inside" keeps the whole picture within the box (never enlarged); "cover" fills the box exactly,
 * cropping the edges.
 */
export const PRESETS = {
  thumb: { width: 320, height: 320, fit: 'inside' },
  email: { width: 600, height: 2000, fit: 'inside' },
  whatsapp: { width: 800, height: 418, fit: 'cover' },
  social_square: { width: 1080, height: 1080, fit: 'cover' },
  social_story: { width: 1080, height: 1920, fit: 'cover' },
  og: { width: 1200, height: 630, fit: 'cover' },
} as const;
export type PresetKey = keyof typeof PRESETS;
export const PRESET_KEYS = Object.keys(PRESETS) as PresetKey[];
export const VARIANTS = ['original', ...PRESET_KEYS] as const;

export type StoredFile = { variant: string; contentType: string; width: number | null; height: number | null; data: Buffer };
export type ProcessedAsset = { original: StoredFile; renditions: StoredFile[]; width: number | null; height: number | null; colours: string[] };

const hex = (value: number) => value.toString(16).padStart(2, '0');

/** Up to 5 dominant colours, most common first: an 8×8 sample, each channel cut to 4 levels. */
async function dominantColours(image: Sharp): Promise<string[]> {
  const { data, info } = await image.clone().resize(8, 8, { fit: 'fill' }).flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true });
  const counts = new Map<string, number>();
  for (let index = 0; index < data.length; index += info.channels) {
    const bucket = [0, 1, 2].map((offset) => Math.min(255, Math.round(data[index + offset]! / 85) * 85));
    const key = `#${bucket.map(hex).join('')}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key]) => key);
}

/**
 * An uploaded image → its kept original (full size, turned upright, every metadata block — EXIF,
 * GPS, XMP, IPTC, comments — removed; WD-33) and one rendition per preset (JPEG, or PNG when the
 * image has transparency). SVGs are kept as text (checked, <metadata> removed) and drawn to PNG
 * for the renditions. Throws "unreadable" when the image cannot be decoded.
 */
export async function processImage(data: Buffer, type: AssetType): Promise<ProcessedAsset> {
  const options = { limitInputPixels: MAX_PIXELS, failOn: 'error' as const };
  let input: Sharp;
  let meta: Metadata;
  try {
    input = sharp(data, { ...options, animated: type === 'image/gif' || type === 'image/webp' });
    meta = await input.metadata();
  } catch {
    throw new Error('unreadable');
  }
  try {
    let original: StoredFile;
    if (type === 'image/svg+xml') {
      original = { variant: 'original', contentType: type, width: meta.width ?? null, height: meta.height ?? null, data: Buffer.from(withoutSvgMetadata(data.toString('utf8')), 'utf8') };
    } else {
      // Sharp writes no metadata unless asked to; rotate() first so the picture stays upright.
      const upright = input.clone().rotate();
      const encoded =
        type === 'image/png' ? upright.png({ compressionLevel: 9 }) : type === 'image/jpeg' ? upright.jpeg({ quality: 92, mozjpeg: true }) : type === 'image/webp' ? upright.webp({ quality: 92 }) : upright.gif();
      const out = await encoded.toBuffer({ resolveWithObject: true });
      original = { variant: 'original', contentType: type, width: out.info.width, height: type === 'image/gif' || type === 'image/webp' ? (meta.pageHeight ?? out.info.height) : out.info.height, data: out.data };
    }
    // Renditions: one still picture (the first frame of an animation).
    const still = sharp(data, { ...options, animated: false }).rotate();
    const alpha = Boolean(meta.hasAlpha);
    const renditions: StoredFile[] = [];
    for (const key of PRESET_KEYS) {
      const preset = PRESETS[key];
      const resized = still.clone().resize(preset.width, preset.height, { fit: preset.fit, withoutEnlargement: preset.fit === 'inside', position: 'centre' });
      const out = await (alpha ? resized.png({ compressionLevel: 9 }) : resized.flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true })).toBuffer({ resolveWithObject: true });
      renditions.push({ variant: key, contentType: alpha ? 'image/png' : 'image/jpeg', width: out.info.width, height: out.info.height, data: out.data });
    }
    return { original, renditions, width: original.width, height: original.height, colours: await dominantColours(still) };
  } catch (error) {
    if (error instanceof Error && /pixel limit|exceeds/i.test(error.message)) throw new Error('too_many_pixels');
    throw new Error('unreadable');
  }
}
