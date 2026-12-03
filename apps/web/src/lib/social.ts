// M12-01 / M12-02: what the Social screens read from the API (/v1/social/*): the connected accounts
// per brand, the posts with their per-network versions, the composer's options and the best times.
import type { Tone } from '@whinora/whin-ui';

/** Codes in message keys use dashes (needs_reconnect → needs-reconnect). */
export const codePart = (code: string) => code.replaceAll('_', '-');

export const NETWORKS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube'] as const;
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
  networks: { network: Network; scopes: string[]; refreshes: boolean }[];
  warningDays: number;
  canConnect: boolean;
};

export type MockConsent = { network: Network; appName: string; scopes: string[]; accounts: { index: number; externalId: string; handle: string; displayName: string }[]; reconnect: boolean };

export type PostStatus = 'draft' | 'awaiting_approval' | 'rejected' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled';
export const POST_STATUSES: readonly PostStatus[] = ['draft', 'awaiting_approval', 'rejected', 'scheduled', 'publishing', 'published', 'failed', 'cancelled'];
export const POST_TONES: Record<PostStatus, Tone> = {
  draft: 'neutral',
  awaiting_approval: 'warning',
  rejected: 'error',
  scheduled: 'info',
  publishing: 'info',
  published: 'success',
  failed: 'error',
  cancelled: 'neutral',
};
export type TargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';
export const TARGET_TONES: Record<TargetStatus, Tone> = { pending: 'neutral', publishing: 'info', published: 'success', failed: 'error', cancelled: 'neutral' };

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

/** X counts every link as 23 characters; the others count characters (emoji and scripts as one each). */
export function weightedLength(text: string, rules: Pick<NetworkRules, 'linkWeight'>): number {
  if (rules.linkWeight === null) return [...text].length;
  let length = 0;
  let rest = text;
  for (const match of text.match(/https?:\/\/\S+/g) ?? []) {
    const at = rest.indexOf(match);
    length += [...rest.slice(0, at)].length + rules.linkWeight;
    rest = rest.slice(at + match.length);
  }
  return length + [...rest].length;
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
