// M12-01 / M12-02: what the Social screens read from the API (/v1/social/*): the connected accounts
// per brand, the posts with their per-network versions, the composer's options and the best times.
import type { IconName, Tone } from '@whinora/whin-ui';

/** Codes in message keys use dashes (needs_reconnect → needs-reconnect). */
export const codePart = (code: string) => code.replaceAll('_', '-');

export const NETWORKS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'] as const;
export type Network = (typeof NETWORKS)[number];

export type AccountState = 'connected' | 'expiring' | 'needs_reconnect' | 'disconnected';
export const ACCOUNT_TONES: Record<AccountState, Tone> = { connected: 'success', expiring: 'warning', needs_reconnect: 'error', disconnected: 'neutral' };

export type Person = { id: string; name: string; role?: string };

export type SocialAccount = {
  id: string;
  brand: { id: string; name: string };
  network: Network;
  mode: 'mock' | 'live';
  handle: string;
  displayName: string;
  language: 'en' | 'ar' | 'hi';
  status: 'connected' | 'needs_reconnect' | 'disconnected';
  state: AccountState;
  statusReason: string | null;
  tokenExpiresAt: string | null;
  refreshes: boolean;
  lastRefreshedAt: string | null;
  scopes: string[];
  postAccess: 'all' | 'listed';
  posters: Person[];
  canPost: boolean;
  connectedBy: string;
  connectedAt: string;
  sample: boolean;
};

export type AccountDetail = SocialAccount & { people: Person[]; canConnect: boolean };

export type AccountsAnswer = {
  items: SocialAccount[];
  brands: { id: string; name: string; language: string; people: Person[] }[];
  networks: { network: Network; scopes: string[]; refreshes: boolean; live?: boolean }[];
  /** M20-07: what a live connection needs (pilot site, the company's switch, the server's app keys). */
  live?: { pilot: boolean; liveSending: boolean; networks: { network: Network; keysPresent: boolean }[] };
  warningDays: number;
  canConnect: boolean;
};

export type MockConsent = { network: Network; appName: string; scopes: string[]; accounts: { index: number; externalId: string; handle: string; displayName: string }[]; reconnect: boolean };

export type PostStatus = 'draft' | 'awaiting_approval' | 'rejected' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled';
export const POST_STATUSES: readonly PostStatus[] = ['draft', 'awaiting_approval', 'rejected', 'scheduled', 'publishing', 'published', 'failed', 'cancelled'];
// Tones as design/finance-ui-guidelines.md §8: Draft is info; waiting words carry a clock.
export const POST_TONES: Record<PostStatus, Tone> = {
  draft: 'info',
  awaiting_approval: 'warning',
  rejected: 'error',
  scheduled: 'info',
  publishing: 'info',
  published: 'success',
  failed: 'error',
  cancelled: 'neutral',
};
export type TargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';
export const POST_ICONS: Partial<Record<PostStatus, IconName>> = { awaiting_approval: 'clock' };
export const TARGET_TONES: Record<TargetStatus, Tone> = { pending: 'warning', publishing: 'info', published: 'success', failed: 'error', cancelled: 'neutral' };
export const TARGET_ICONS: Partial<Record<TargetStatus, IconName>> = { pending: 'clock' };
/** A handle (@name, a page name) inside text that may run right to left: kept left to right. */
export const ltr = (text: string) => `\u2066${text}\u2069`;

export type Media = { id: string; kind: 'image' | 'video' | 'document'; contentType: string; name: string };

export type Check = { code: string; severity: 'block' | 'warn'; source: 'network' | 'brand'; term?: string; params?: Record<string, string | number> };

export type PostTarget = {
  id: string;
  account: { id: string; network: Network; handle: string; displayName: string; language: 'en' | 'ar' | 'hi'; state: AccountState } | null;
  network: Network;
  text: string | null;
  title: string | null;
  assetIds: string[] | null;
  finalText: string;
  length: number;
  maxLength: number;
  media: Media[];
  shortUrl: string | null;
  status: TargetStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  externalUrl: string | null;
  publishedAt: string | null;
  reach: number | null;
  engagement: number | null;
  checks: Check[] | null;
};

export type SocialPost = {
  id: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  name: string;
  text: string;
  linkUrl: string | null;
  otherDomainOk: boolean;
  assetIds: string[];
  media: Media[];
  status: PostStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  version: number;
  approval: { inboxRequestId: string | null; submittedBy: string | null; submittedAt: string | null; decidedBy: string | null; decidedAt: string | null; reason: string | null };
  targets: PostTarget[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  sample: boolean;
  can: { edit: boolean; submit: boolean; cancel: boolean; remove: boolean; retry: boolean };
};

export type PostsAnswer = { items: SocialPost[]; counts: Partial<Record<PostStatus, number>>; canCreate: boolean };

export type NetworkRules = {
  maxText: number;
  linkWeight: number | null;
  maxHashtags: number | null;
  maxImages: number;
  maxVideos: number;
  needsMedia: boolean;
  needsVideo: boolean;
  imageTypes: string[];
  titleMax: number | null;
  linksNotClickable: boolean;
};

export type ComposerOptions = {
  brands: { id: string; name: string }[];
  brandId: string | null;
  accounts: { id: string; network: Network; handle: string; displayName: string; language: 'en' | 'ar' | 'hi'; state: AccountState; canPost: boolean }[];
  campaigns: { id: string; name: string; status: string; startsOn: string | null; endsOn: string | null }[];
  assets: { id: string; name: string; kind: 'image' | 'video'; contentType: string; width: number | null; height: number | null }[];
  networks: Network[];
  rules: Record<Network, NetworkRules>;
};

export type BestTimeAnswer = {
  timeZone: string;
  country: string;
  historyDays: number;
  items: { network: Network; source: 'brand_history' | 'country_default'; basedOn: number; slots: { weekday: number; time: string; score: number | null }[]; next: string[] }[];
};

// The same as the API (social-networks.ts). X counts text as twitter-text v3 does (M12 system test CW5): characters in these ranges weigh 1,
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

/** X weighs characters and links as above; the others count characters (code points). */
export function weightedLength(text: string, rules: Pick<NetworkRules, 'linkWeight'>): number {
  if (rules.linkWeight === null) return [...text].length;
  let length = 0;
  let last = 0;
  for (const match of text.matchAll(LINK_IN_TEXT)) {
    length += xWeight(text.slice(last, match.index)) + rules.linkWeight;
    last = (match.index ?? 0) + match[0].length;
  }
  return length + xWeight(text.slice(last));
}

/** The text a network would get: the short link in place of {link}, or on its own line (as the API). */
export function finalText(text: string, link: string | null): string {
  if (text.includes('{link}')) return text.replaceAll('{link}', link ?? '').trim();
  return link ? `${text.trimEnd()}\n${link}` : text;
}

/** The parts of a time in a time zone, for the date and time fields (YYYY-MM-DD, HH:MM). */
export function zonedParts(iso: string, timeZone: string): { date: string; time: string } {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso))
        .map((part) => [part.type, part.value]),
    );
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  } catch {
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
}

/** A date and time typed in the company's time zone → the moment (ISO, UTC). */
export function zonedToIso(date: string, time: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match || !clock) return null;
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(clock[1]), Number(clock[2]));
  // Two passes: the zone's offset at the guess, then at the corrected time (daylight saving edges).
  let at = guess;
  for (let pass = 0; pass < 2; pass += 1) {
    const shown = zonedParts(new Date(at).toISOString(), timeZone);
    const asUtc = Date.parse(`${shown.date}T${shown.time}:00Z`);
    at += guess - asUtc;
  }
  return new Date(at).toISOString();
}
