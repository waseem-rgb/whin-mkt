// M11-01, M11-02, M11-03: the pure rules of website tracking, the consent banner and short links —
// what a hit may carry (path, UTM, custom event fields), bots, allowed domains, the keyed hashes,
// the UTM naming rules with typo hints, and safe short-link addresses. No database here.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { BANNER_TEXT_KEYS, type BannerTextKey, type LoadedPack, type LocalText } from '../country-packs/pack-types.js';

// ------------------------------------------------------------ hits

/** Known robots, crawlers, previews and headless browsers (not counted as views). */
export const BOT_AGENT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python-requests|httpclient|phantom|puppeteer|playwright|selenium/i;

export function isBot(userAgent: string | null | undefined): boolean {
  return !userAgent || BOT_AGENT.test(userAgent);
}

/** The browser's own random ids (visitor, session, consent reference). */
export const BROWSER_ID = /^[A-Za-z0-9_-]{16,40}$/;
export const EVENT_NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const LINK_CODE = /^[A-Za-z0-9]{7}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Text as a person would read it: %-escapes decoded (twice at most), full-width and other look-alike
 * characters folded (NFKC), lower case. Used only to test for emails and phone numbers.
 */
export function plainText(value: string): string {
  let text = value;
  for (let round = 0; round < 2 && /%[0-9a-f]{2}/i.test(text); round += 1) {
    try {
      text = decodeURIComponent(text);
    } catch {
      text = text.replace(/%40/gi, '@');
      break;
    }
  }
  return text.normalize('NFKC').toLowerCase();
}

/** An email address, also written "x[at]y", "x (at) y" or "x at y dot example" (WD-142). */
const EMAIL_LIKE = /@|[[({<]\s*at\s*[\])}>]|\S\s+at\s+\S+\s+dot\s+\S/;
/** A run of digits with phone separators (+ space ( ) . -). */
const DIGIT_RUN = /\+?\d[\d\s().-]*\d/g;
/** WD-142: nine digits or more in one run reads as a phone number (or an account / order number). */
export const PHONE_DIGITS = 9;

/** True when the text holds something that looks like an email address or a phone number. */
export function looksPersonal(value: string): boolean {
  const text = plainText(value);
  if (EMAIL_LIKE.test(text)) return true;
  for (const run of text.match(DIGIT_RUN) ?? []) if (run.replace(/\D/g, '').length >= PHONE_DIGITS) return true;
  return false;
}

/** A number that could be a phone number: nine digits or more before the decimal point. */
export function numberLooksPersonal(value: number): boolean {
  return Math.trunc(Math.abs(value)).toString().replace(/\D/g, '').length >= PHONE_DIGITS || Math.abs(value) >= 1e21;
}

/** WD-142: path parts that look like an email or a long number are replaced by "[hidden]". */
export function maskPath(path: string): string {
  return path
    .split('/')
    .map((part) => (part && looksPersonal(part) ? '[hidden]' : part))
    .join('/');
}

/** A page path as the script sends it: "/" plus at most 300 characters, never the query or #part. */
export function readPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  const path = maskPath(value.split(/[?#]/)[0]!.replace(/[\u0000-\u001f\u007f]/g, ''));
  return path.slice(0, 300) || '/';
}

/** A host name (lower case, no port), or null. */
export function hostOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    return url.hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

export const UTM_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
export type UtmField = (typeof UTM_FIELDS)[number];
export type UtmTags = Partial<Record<UtmField, string>>;
const UTM_QUERY: Record<string, UtmField> = { us: 'utm_source', um: 'utm_medium', uc: 'utm_campaign', ut: 'utm_term', ux: 'utm_content' };

/** The UTM tags of a hit (short query names), trimmed, lower case, at most 100 characters each. */
export function readHitUtm(query: Record<string, unknown>): UtmTags {
  const out: UtmTags = {};
  for (const [short, field] of Object.entries(UTM_QUERY)) {
    const value = query[short];
    if (typeof value !== 'string') continue;
    const clean = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 100);
    if (clean) out[field] = clean;
  }
  return out;
}

/**
 * WD-132: the only fields a custom event may carry (whin.track('name', { … })). Anything else is
 * dropped, as is any value that looks like an email address or a phone number (also %-escaped,
 * full-width or "[at]" written; numbers with nine digits or more — WD-142). At most 10 fields;
 * text at most 100 characters; numbers finite; true / false.
 */
export const EVENT_PROPS = ['label', 'category', 'value', 'currency', 'item_id', 'item_name', 'quantity', 'step', 'method', 'plan', 'content_type', 'position', 'variant'] as const;
export const MAX_PROPS_JSON = 1000;

export function readProps(value: unknown): { props: Record<string, string | number | boolean>; dropped: number } {
  const props: Record<string, string | number | boolean> = {};
  let dropped = 0;
  if (typeof value !== 'string' || !value || value.length > MAX_PROPS_JSON) return { props, dropped: value ? 1 : 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { props, dropped: 1 };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { props, dropped: 1 };
  for (const [key, raw] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(EVENT_PROPS as readonly string[]).includes(key) || Object.keys(props).length >= 10) {
      dropped += 1;
      continue;
    }
    if (typeof raw === 'boolean') props[key] = raw;
    else if (typeof raw === 'number' && Number.isFinite(raw) && !numberLooksPersonal(raw)) props[key] = raw;
    else if (typeof raw === 'string' && raw.trim() && !looksPersonal(raw)) props[key] = raw.trim().slice(0, 100);
    else dropped += 1;
  }
  return { props, dropped };
}

/** The browser's random id kept only as a keyed hash (per company and site). */
export function keyedHash(secret: string, kind: 'visitor' | 'session', tenantId: string, siteId: string, raw: string): string {
  return createHmac('sha256', secret).update(`site-${kind}:${tenantId}:${siteId}:${raw}`).digest('hex');
}

// ------------------------------------------------------------ allowed domains

/** A domain the settings may list: "www.lotus-home.example" or "*.lotus-home.example". */
const DOMAIN = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export function readDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase().replace(/\.$/, '');
  return clean.length <= 253 && DOMAIN.test(clean) ? clean : null;
}

/** Exact host, or any sub-domain for "*.domain" (the bare domain itself needs its own line). */
export function domainAllowed(host: string, patterns: readonly string[]): boolean {
  const name = host.toLowerCase();
  return patterns.some((pattern) => (pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) && name.length > pattern.length - 1 : name === pattern));
}

// ------------------------------------------------------------ consent banner

export type BannerTexts = Record<BannerTextKey, string>;
export const BANNER_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type BannerLanguage = (typeof BANNER_LANGUAGES)[number];
const BANNER_LIMITS: Record<BannerTextKey, number> = { title: 80, body: 600, acceptAll: 40, rejectAll: 40, customise: 40, save: 40, necessary: 40, necessaryText: 200, analytics: 40, analyticsText: 200, marketing: 40, marketingText: 200, policyLink: 60, settingsLink: 40 };

/** The pack's default words for the banner (English words where a pack has none). */
export function defaultBannerTexts(pack: Pick<LoadedPack, 'tracking'>, language: BannerLanguage): BannerTexts {
  const source = pack.tracking?.banner;
  const fallback: Record<BannerTextKey, LocalText> = source ?? (Object.fromEntries(BANNER_TEXT_KEYS.map((key) => [key, { en: key, ar: key, hi: key }])) as Record<BannerTextKey, LocalText>);
  return Object.fromEntries(BANNER_TEXT_KEYS.map((key) => [key, fallback[key][language]])) as BannerTexts;
}

/** Banner words as typed: every key, trimmed, within its length; problems name "texts.<lang>.<key>". */
export function readBannerTexts(value: unknown, language: BannerLanguage, problems: { field: string; code: 'field_required' | 'field_too_long' }[]): BannerTexts {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const out = {} as BannerTexts;
  for (const key of BANNER_TEXT_KEYS) {
    const text = typeof input[key] === 'string' ? (input[key] as string).trim() : '';
    if (!text) problems.push({ field: `texts.${language}.${key}`, code: 'field_required' });
    else if (text.length > BANNER_LIMITS[key]) problems.push({ field: `texts.${language}.${key}`, code: 'field_too_long' });
    out[key] = text.slice(0, BANNER_LIMITS[key]);
  }
  return out;
}

/** WD-133: the proof of one banner choice — a hash over everything that was chosen and when. */
export function proofHash(input: { siteId: string; consentRef: string; bannerVersion: number; action: string; analytics: boolean; marketing: boolean; language: string; at: Date }): string {
  return createHash('sha256')
    .update([input.siteId, input.consentRef, input.bannerVersion, input.action, input.analytics ? 1 : 0, input.marketing ? 1 : 0, input.language, input.at.toISOString()].join('|'))
    .digest('hex');
}

// ------------------------------------------------------------ UTM rules

export type UtmRules = { sources: string[]; mediums: string[]; separator: '-' | '_' };
/** WD-135: the rules a company starts with (the activity tags of M04-02 are all in them). */
export const DEFAULT_UTM_RULES: UtmRules = {
  sources: ['email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'website', 'event', 'google', 'facebook', 'instagram', 'linkedin', 'youtube', 'newsletter', 'qr', 'partner'],
  mediums: ['email', 'messaging', 'sms', 'push', 'social', 'cpc', 'paid_social', 'display', 'landing_page', 'offline', 'referral', 'organic', 'qr', 'print'],
  separator: '-',
};
export const UTM_VALUE = /^[a-z0-9][a-z0-9._-]{0,99}$/;

/** A typed value turned into the rules' form: lower case, words joined by the separator. */
export function normaliseUtm(text: string, separator: '-' | '_'): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, separator)
    .replace(/[-_]+/g, (run) => (run.includes(separator) || run.length > 1 ? separator : run))
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, 100);
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length]!;
}

/** The closest allowed value (at most 2 letters away), for "did you mean …?". */
export function closest(value: string, allowed: readonly string[]): string | null {
  let best: { value: string; distance: number } | null = null;
  for (const candidate of allowed) {
    const d = distance(value, candidate);
    if (d <= 2 && d < value.length && (!best || d < best.distance)) best = { value: candidate, distance: d };
  }
  return best?.value ?? null;
}

export type UtmIssue = { field: UtmField; kind: 'missing' | 'uppercase' | 'spaces' | 'invalid' | 'not_allowed' | 'separator'; value: string; suggestion: string | null };

/**
 * WD-135: what is wrong with UTM tags against the company's rules. Source, medium and campaign are
 * needed; every value lower case with no spaces; source and medium from the allowed lists (with the
 * closest allowed value as a suggestion); campaign and content use the company's separator.
 */
export function checkUtm(tags: Partial<Record<UtmField, string | null | undefined>>, rules: UtmRules): UtmIssue[] {
  const issues: UtmIssue[] = [];
  const other = rules.separator === '-' ? '_' : '-';
  for (const field of UTM_FIELDS) {
    const raw = tags[field] ?? '';
    if (!raw) {
      if (field === 'utm_source' || field === 'utm_medium' || field === 'utm_campaign') issues.push({ field, kind: 'missing', value: '', suggestion: null });
      continue;
    }
    const fixed = normaliseUtm(raw, rules.separator);
    if (/\s/.test(raw.trim()) || raw !== raw.trim()) issues.push({ field, kind: 'spaces', value: raw, suggestion: fixed || null });
    else if (raw !== raw.toLowerCase()) issues.push({ field, kind: 'uppercase', value: raw, suggestion: fixed || null });
    else if (!UTM_VALUE.test(raw)) issues.push({ field, kind: 'invalid', value: raw, suggestion: fixed || null });
    const value = fixed;
    if (field === 'utm_source' || field === 'utm_medium') {
      const allowed = field === 'utm_source' ? rules.sources : rules.mediums;
      if (value && !allowed.includes(value)) issues.push({ field, kind: 'not_allowed', value: raw, suggestion: closest(value, allowed) });
    } else if ((field === 'utm_campaign' || field === 'utm_content') && value.includes(other) && !value.includes(rules.separator)) {
      issues.push({ field, kind: 'separator', value: raw, suggestion: value.replaceAll(other, rules.separator) });
    }
  }
  return issues;
}

/** The UTM tags written in an address (as typed, not changed). */
export function utmOfUrl(url: string): Partial<Record<UtmField, string>> {
  const out: Partial<Record<UtmField, string>> = {};
  try {
    const parsed = new URL(url);
    for (const field of UTM_FIELDS) {
      const value = parsed.searchParams.get(field);
      if (value !== null) out[field] = value;
    }
  } catch {
    // Not an address: no tags.
  }
  return out;
}

// ------------------------------------------------------------ short links

/** WD-136: an address a short link may lead to — http(s) only, no user name or password, a real host. */
export function safeDestination(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || !url.hostname.includes('.')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The address a short link opens: the destination with its UTM tags and the link's code (wl). */
export function linkTarget(destination: string, utm: UtmTags, code: string): string {
  const url = new URL(destination);
  for (const field of UTM_FIELDS) {
    const value = utm[field];
    if (value) url.searchParams.set(field, value);
  }
  url.searchParams.set('wl', code);
  return url.toString();
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** A new 7-character code (no 0/O, 1/l/I to keep it readable when printed). */
export function newLinkCode(): string {
  const bytes = randomBytes(7);
  return Array.from(bytes, (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join('');
}
