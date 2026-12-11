// M12-01, M12-02: what each social network allows, with no database (unit-tested in
// social-rules.test.ts). The limits are the networks' own published ones (December 2026):
//  - Facebook Page post: 63,206 characters; up to 10 photos or 1 video.
//  - Instagram (Business) feed post: caption 2,200 characters, at most 30 hashtags; 1 to 10 photos
//    (JPEG / PNG) or 1 video — a post needs media. Links in captions are not clickable (warning).
//  - LinkedIn post: 3,000 characters; up to 9 photos or 1 video.
//  - X post: 280 characters, every link counts as 23 (t.co); up to 4 photos or 1 video, never both.
//  - YouTube video: title up to 100 characters (required), description up to 5,000; exactly 1 video.
//  - TikTok video (M20-07): caption up to 2,200 characters; exactly 1 MP4 video, no photos; links in
//    captions are not clickable (warning).
// Media come from the brand's asset library (content.assets); PDFs are not posted anywhere.

export const NETWORKS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'] as const;
export type Network = (typeof NETWORKS)[number];

export function isNetwork(value: unknown): value is Network {
  return typeof value === 'string' && (NETWORKS as readonly string[]).includes(value);
}

export type NetworkRules = {
  maxText: number;
  /** X counts every link as this many characters. */
  linkWeight: number | null;
  maxHashtags: number | null;
  maxImages: number;
  maxVideos: number;
  /** A post must have at least one photo or video. */
  needsMedia: boolean;
  /** Exactly one video (YouTube). */
  needsVideo: boolean;
  /** Photos and a video may not be mixed. */
  noMixing: boolean;
  imageTypes: readonly string[];
  /** YouTube: a title is required, up to this length. */
  titleMax: number | null;
  /** Links in the text are not clickable (Instagram): a warning, never a block. */
  linksNotClickable: boolean;
  /** The OAuth scopes the mock consent screen shows (the networks' real scope names). */
  scopes: readonly string[];
  /** Long-lived access tokens without refresh (days), or short ones with a refresh token (minutes). */
  token: { refresh: false; days: number } | { refresh: true; minutes: number };
  /** utm_source for the short link (falls back to "social" when the company's UTM rules lack it). */
  utmSource: string;
};

const PHOTOS = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const NETWORK_RULES: Record<Network, NetworkRules> = {
  facebook: { maxText: 63_206, linkWeight: null, maxHashtags: null, maxImages: 10, maxVideos: 1, needsMedia: false, needsVideo: false, noMixing: true, imageTypes: [...PHOTOS, 'image/gif'], titleMax: null, linksNotClickable: false, scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], token: { refresh: false, days: 60 }, utmSource: 'facebook' },
  instagram: { maxText: 2_200, linkWeight: null, maxHashtags: 30, maxImages: 10, maxVideos: 1, needsMedia: true, needsVideo: false, noMixing: true, imageTypes: ['image/jpeg', 'image/png'], titleMax: null, linksNotClickable: true, scopes: ['instagram_basic', 'instagram_content_publish', 'pages_show_list'], token: { refresh: false, days: 60 }, utmSource: 'instagram' },
  linkedin: { maxText: 3_000, linkWeight: null, maxHashtags: null, maxImages: 9, maxVideos: 1, needsMedia: false, needsVideo: false, noMixing: true, imageTypes: [...PHOTOS, 'image/gif'], titleMax: null, linksNotClickable: false, scopes: ['w_organization_social', 'r_organization_social', 'rw_organization_admin'], token: { refresh: false, days: 60 }, utmSource: 'linkedin' },
  x: { maxText: 280, linkWeight: 23, maxHashtags: null, maxImages: 4, maxVideos: 1, needsMedia: false, needsVideo: false, noMixing: true, imageTypes: [...PHOTOS, 'image/gif'], titleMax: null, linksNotClickable: false, scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'], token: { refresh: true, minutes: 120 }, utmSource: 'x' },
  youtube: { maxText: 5_000, linkWeight: null, maxHashtags: 15, maxImages: 0, maxVideos: 1, needsMedia: true, needsVideo: true, noMixing: true, imageTypes: [], titleMax: 100, linksNotClickable: false, scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'], token: { refresh: true, minutes: 60 }, utmSource: 'youtube' },
  tiktok: { maxText: 2_200, linkWeight: null, maxHashtags: null, maxImages: 0, maxVideos: 1, needsMedia: true, needsVideo: true, noMixing: true, imageTypes: [], titleMax: null, linksNotClickable: true, scopes: ['user.info.basic', 'video.publish', 'video.upload'], token: { refresh: true, minutes: 1_440 }, utmSource: 'tiktok' },
};

/** Days before a token without refresh expires that the owner is told (Inbox) — WD-148. */
export const EXPIRY_WARNING_DAYS = 7;

export type MediaInfo = { id: string; kind: 'image' | 'video' | 'document'; contentType: string; name: string };

/** A problem with one network's version of a post: `block` stops submitting, `warn` is shown. */
export type VariantProblem = { code: SocialCheckCode; severity: 'block' | 'warn'; params?: Record<string, string | number> };
export type SocialCheckCode =
  | 'social_text_required'
  | 'social_text_too_long'
  | 'social_title_required'
  | 'social_title_too_long'
  | 'social_too_many_hashtags'
  | 'social_media_required'
  | 'social_video_required'
  | 'social_too_many_images'
  | 'social_too_many_videos'
  | 'social_media_mixed'
  | 'social_media_type'
  | 'social_link_not_clickable';

const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

// X counts text as twitter-text v3 does (M12 system test CW5): characters in these ranges weigh 1,
// every other character 2 (CJK, most symbols), an emoji (with its joiners and skin tones) 2, and
// every link 23 — also a bare address such as "www.example/sale" or "lotus-home.in/sale".
const X_LIGHT: [number, number][] = [[0x0000, 0x10ff], [0x2000, 0x200d], [0x2010, 0x201f], [0x2032, 0x2037]];
const LINK_IN_TEXT = /(?:https?:\/\/|www\.)[^\s]+|(?<![\p{L}\p{N}@._-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|info|biz|io|co|ai|app|dev|in|ae|uk|us|me|shop|store|online|site|example|test)(?![\p{L}\p{N}-])(?:[/?#][^\s]*)?/giu;
const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

function xWeight(text: string): number {
  let length = 0;
  for (const { segment } of graphemes.segment(text.normalize('NFC'))) {
    // An emoji: a pictograph outside the light range (© ® ™ on their own count as text), or any with the emoji style mark.
    if (PICTOGRAPHIC.test(segment) && (segment.includes('\uFE0F') || [...segment].some((char) => char.codePointAt(0)! > 0x2100))) {
      length += 2;
      continue;
    }
    for (const char of segment) {
      const code = char.codePointAt(0)!;
      length += X_LIGHT.some(([from, to]) => code >= from && code <= to) ? 1 : 2;
    }
  }
  return length;
}

/** Characters as the network counts them: code points; X weighs them as above (links 23). */
export function weightedLength(text: string, network: Network): number {
  const rules = NETWORK_RULES[network];
  if (!rules.linkWeight) return [...text].length;
  let length = 0;
  let last = 0;
  for (const match of text.matchAll(LINK_IN_TEXT)) {
    length += xWeight(text.slice(last, match.index)) + rules.linkWeight;
    last = match.index + match[0].length;
  }
  return length + xWeight(text.slice(last));
}

export function hashtagsIn(text: string): number {
  return [...text.matchAll(HASHTAG)].length;
}

/**
 * The text that goes out: the short link replaces "{link}", or is added on a new line at the end.
 * No link: "{link}" is removed.
 */
export function finalText(text: string, shortUrl: string | null): string {
  if (!shortUrl) return text.replace(/\{link\}/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (text.includes('{link}')) return text.replace(/\{link\}/g, shortUrl);
  return text.trim() ? `${text.trim()}\n${shortUrl}` : shortUrl;
}

/** Checks one network's version: the final text (with its link), the title and the media. */
export function checkVariant(network: Network, input: { text: string; title: string | null; media: MediaInfo[]; hasLink: boolean }): VariantProblem[] {
  const rules = NETWORK_RULES[network];
  const problems: VariantProblem[] = [];
  const length = weightedLength(input.text, network);
  if (!input.text.trim() && network !== 'youtube' && input.media.length === 0) problems.push({ code: 'social_text_required', severity: 'block' });
  if (length > rules.maxText) problems.push({ code: 'social_text_too_long', severity: 'block', params: { length, max: rules.maxText } });
  if (rules.titleMax !== null) {
    const title = (input.title ?? '').trim();
    if (!title) problems.push({ code: 'social_title_required', severity: 'block' });
    else if ([...title].length > rules.titleMax) problems.push({ code: 'social_title_too_long', severity: 'block', params: { length: [...title].length, max: rules.titleMax } });
  }
  const tags = hashtagsIn(input.text);
  if (rules.maxHashtags !== null && tags > rules.maxHashtags) problems.push({ code: 'social_too_many_hashtags', severity: 'block', params: { count: tags, max: rules.maxHashtags } });
  const images = input.media.filter((item) => item.kind === 'image');
  const videos = input.media.filter((item) => item.kind === 'video');
  if (rules.needsVideo && videos.length === 0) problems.push({ code: 'social_video_required', severity: 'block' });
  else if (rules.needsMedia && input.media.length === 0) problems.push({ code: 'social_media_required', severity: 'block' });
  if (images.length > rules.maxImages) problems.push({ code: 'social_too_many_images', severity: 'block', params: { count: images.length, max: rules.maxImages } });
  if (videos.length > rules.maxVideos) problems.push({ code: 'social_too_many_videos', severity: 'block', params: { count: videos.length, max: rules.maxVideos } });
  if (rules.noMixing && images.length > 0 && videos.length > 0) problems.push({ code: 'social_media_mixed', severity: 'block' });
  for (const item of input.media) {
    const ok = item.kind === 'video' ? item.contentType === 'video/mp4' && rules.maxVideos > 0 : item.kind === 'image' && rules.imageTypes.includes(item.contentType);
    if (!ok) problems.push({ code: 'social_media_type', severity: 'block', params: { name: item.name } });
  }
  if (rules.linksNotClickable && input.hasLink) problems.push({ code: 'social_link_not_clickable', severity: 'warn' });
  return problems;
}

// ------------------------------------------------------------------ best time

/** A country pack's default posting times for one network: ISO weekdays (1 = Monday) and a local time. */
export type DefaultSlot = { days: number[]; time: string };
/** A published post's local time and how it did. */
export type EngagementRow = { weekday: number; hour: number; engagement: number; reach: number };
export type TimeSlot = { weekday: number; time: string };
export type BestTimeAnswer = { source: 'brand_history' | 'country_default'; basedOn: number; slots: (TimeSlot & { score: number | null })[] };

/** WD-149: the brand's own data is used once it has this many published posts on the network (last 90 days). */
export const MIN_HISTORY_POSTS = 5;
/** WD-168: suggested times stay in the day, 07:00 to 21:59 company time (a night post is never offered). */
export const DAY_HOURS = { from: 7, to: 22 };

/**
 * The best weekday-and-hour slots: from the brand's own published posts on the network when there are
 * enough (mean engagement rate per slot, best first, at most 3), else the country pack's defaults.
 */
export function bestTimes(history: EngagementRow[], defaults: DefaultSlot[]): BestTimeAnswer {
  if (history.length >= MIN_HISTORY_POSTS) {
    const slots = new Map<string, { weekday: number; hour: number; total: number; n: number }>();
    for (const row of history) {
      if (row.hour < DAY_HOURS.from || row.hour >= DAY_HOURS.to) continue;
      const key = `${row.weekday}:${row.hour}`;
      const slot = slots.get(key) ?? { weekday: row.weekday, hour: row.hour, total: 0, n: 0 };
      slot.total += row.reach > 0 ? row.engagement / row.reach : 0;
      slot.n += 1;
      slots.set(key, slot);
    }
    const ranked = [...slots.values()]
      .map((slot) => ({ weekday: slot.weekday, time: `${String(slot.hour).padStart(2, '0')}:00`, score: Math.round((slot.total / slot.n) * 10_000) / 100 }))
      .sort((a, b) => b.score - a.score || a.weekday - b.weekday || a.time.localeCompare(b.time))
      .slice(0, 3);
    if (ranked.length) return { source: 'brand_history', basedOn: history.length, slots: ranked };
  }
  const slots = defaults.flatMap((slot) => slot.days.map((weekday) => ({ weekday, time: slot.time, score: null })));
  return { source: 'country_default', basedOn: history.length, slots: slots.sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time)) };
}

/**
 * The next times (ISO, UTC) that fall on the slots, after `after`, in the company's time zone.
 * `offsetOf(date)` gives the zone's offset in minutes for a UTC moment (Intl based).
 */
export function nextSlotTimes(slots: TimeSlot[], after: Date, timeZone: string, count = 3): string[] {
  const out: number[] = [];
  const start = localParts(after, timeZone);
  for (let day = 0; day < 15 && out.length < 50; day += 1) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + day));
    const weekday = ((date.getUTCDay() + 6) % 7) + 1;
    for (const slot of slots) {
      if (slot.weekday !== weekday) continue;
      const [hour, minute] = slot.time.split(':').map(Number) as [number, number];
      const at = zonedToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute, timeZone);
      if (at.getTime() > after.getTime()) out.push(at.getTime());
    }
  }
  return [...new Set(out)].sort((a, b) => a - b).slice(0, count).map((ms) => new Date(ms).toISOString());
}

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

/** A wall-clock time in a zone as a UTC moment (two passes cover a DST change; IN and AE have none). */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let at = guess;
  for (let pass = 0; pass < 2; pass += 1) {
    const local = localParts(new Date(at), timeZone);
    const shown = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    at += guess - shown;
  }
  return new Date(at);
}

/** The weekday (1 = Monday) and hour of a moment in a zone. */
export function weekdayHour(at: Date, timeZone: string): { weekday: number; hour: number } {
  const local = localParts(at, timeZone);
  const date = new Date(Date.UTC(local.year, local.month - 1, local.day));
  return { weekday: ((date.getUTCDay() + 6) % 7) + 1, hour: local.hour };
}
