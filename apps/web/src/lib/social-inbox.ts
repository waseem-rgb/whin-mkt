// M12-03 / M12-04: what the social inbox and listening screens read from the API
// (/v1/social/inbox*, /v1/social/listening*).
import type { Tone } from '@whinora/whin-ui';
import type { Network } from './social';

export const ITEM_KINDS = ['comment', 'dm', 'mention'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const SENTIMENTS = ['positive', 'neutral', 'negative'] as const;
export type Sentiment = (typeof SENTIMENTS)[number];
export const SENTIMENT_TONES: Record<Sentiment, Tone> = { positive: 'success', neutral: 'neutral', negative: 'error' };
export const INBOX_VIEWS = ['all', 'mine', 'unassigned'] as const;
export const REPLY_TONES: Record<string, Tone> = { queued: 'info', sending: 'info', sent: 'success', failed: 'error' };
export const LISTEN_NETWORKS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'web'] as const;

export type DmWindow = { applies: boolean; open: boolean; closesAt: string | null; minutesLeft: number };

export type InboxItem = {
  id: string;
  brand: { id: string; name: string };
  account: { id: string; handle: string; name: string; network: Network; status: string };
  network: Network;
  kind: ItemKind;
  /** null: a direct message the person may not read (no contacts:view). */
  author: { handle: string; name: string } | null;
  text: string | null;
  language: 'en' | 'ar' | 'hi';
  sentiment: Sentiment;
  sentimentScore: number;
  instructionLike: boolean;
  status: 'open' | 'closed';
  assignedTo: { id: string; name: string } | null;
  tags: string[];
  unread: boolean;
  receivedAt: string;
  post: { name: string | null; url: string | null } | null;
  lead: { id: string; status: string; system: 'built_in' | 'crm'; title: string } | null;
  replies: number;
  window: DmWindow | null;
  sample: boolean;
};

export type InboxList = {
  items: InboxItem[];
  counts: { open: number; mine: number; unassigned: number; negative: number; unread: number };
  tags: string[];
  canSimulate: boolean;
  simulateAccounts: { id: string; network: Network; handle: string; name: string }[];
};

export type ThreadEntry =
  | { type: 'in'; id: string; at: string; text: string | null; current: boolean }
  | { type: 'out'; id: string; at: string; text: string | null; status: 'queued' | 'sending' | 'sent' | 'failed'; error: string | null; url: string | null; by: string; aiDrafted: boolean; attempts: number; nextAttemptAt: string | null };

export type InboxDetail = InboxItem & {
  thread: ThreadEntry[];
  replyLimit: number;
  accountState: string;
  can: { manage: boolean; reply: boolean; replyBlocked: 'role' | 'account_access' | 'needs_reconnect' | null; draft: boolean; createLead: boolean; seeText: boolean };
};

export type SocialDraft = { text: string; language: 'en' | 'ar' | 'hi'; confidence: string; reasons: string[]; callId: string; agentName: string; window: DmWindow | null; flagged: boolean };

export type ListeningKeyword = { id: string; brand: { id: string; name: string }; keyword: string; active: boolean; lastPolledAt: string | null; createdBy: string; createdAt: string; week: number; negative: number; day: number };
export type ListeningAlert = { id: string; brand: { id: string; name: string }; keyword: string; kind: 'mentions' | 'negative'; day: string; count: number; baseline: string; createdAt: string };
export type SummaryFigures = {
  total: number;
  previous: number;
  changePercent: number | null;
  sentiment: Record<Sentiment, number>;
  keywords: { keyword: string; mentions: number; negative: number }[];
  networks: { network: string; mentions: number }[];
  spikes: number;
};
export type ListeningSummary = { id: string; brand: { id: string; name: string }; weekStart: string; weekEnd: string; figures: SummaryFigures; createdAt: string };
export type ListeningOverview = {
  brands: { id: string; name: string }[];
  keywords: ListeningKeyword[];
  alerts: ListeningAlert[];
  summaries: ListeningSummary[];
  rule: { minMentions: number; minNegative: number; factor: number; baselineDays: number };
  maxKeywords: number;
  canEdit: boolean;
  canSimulate: boolean;
};
export type Mention = { id: string; brand: { id: string; name: string }; keyword: { id: string; text: string }; network: string; author: { handle: string; name: string }; text: string; url: string | null; language: string; sentiment: Sentiment; sentimentScore: number; instructionLike: boolean; publishedAt: string };
export type MentionsAnswer = { items: Mention[]; week: Record<Sentiment, number> };

/** "Closes in 3 h 20 min". */
export function windowParts(minutes: number): { hours: number; minutes: number } {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/** Characters as X counts them (every link 23); other networks: code points. */
export function replyLength(text: string, network: Network): number {
  if (network !== 'x') return [...text].length;
  let length = 0;
  let last = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s]+/gi)) {
    length += [...text.slice(last, match.index)].length + 23;
    last = match.index + match[0].length;
  }
  return length + [...text.slice(last)].length;
}
