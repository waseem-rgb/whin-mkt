// M07-04: the pure rules of the shared inbox ("Conversations"), tested without a database:
// - WhatsApp's 24-hour customer service window (Meta's rule, WD-54): a free-form reply may go only
//   within 24 hours of the person's last message; after that only an approved template;
// - the category a reply is sent in (WhatsApp: "service" inside the window; SMS: the country pack's
//   service category, India's DLT "service-implicit");
// - tags (short, lower case) and the list filters.
import type { Category, LoadedPack } from '../country-packs/pack-types.js';

/** Meta's customer service window, in hours, counted from the person's last message. */
export const SERVICE_WINDOW_HOURS = 24;
const HOUR_MS = 3_600_000;

export type ServiceWindow = {
  /** Free-form WhatsApp replies are allowed now. */
  open: boolean;
  /** When the window closes (or closed); null when the person never wrote. */
  closesAt: string | null;
  /** Whole minutes left (0 when closed). */
  minutesLeft: number;
};

/** The window for a conversation whose last inbound message came at `lastInboundAt`, seen at `now`. */
export function serviceWindow(lastInboundAt: Date | null, now: Date): ServiceWindow {
  if (!lastInboundAt) return { open: false, closesAt: null, minutesLeft: 0 };
  const closes = lastInboundAt.getTime() + SERVICE_WINDOW_HOURS * HOUR_MS;
  const left = closes - now.getTime();
  return { open: left > 0, closesAt: new Date(closes).toISOString(), minutesLeft: left > 0 ? Math.floor(left / 60_000) : 0 };
}

/**
 * The category a typed reply goes in. WhatsApp: "service" (a reply inside the window, no template).
 * SMS: the pack's own service category when it lists SMS categories (India's DLT "service-implicit"),
 * otherwise "service".
 */
export function replyCategory(channel: 'whatsapp' | 'sms', pack: Pick<LoadedPack, 'channels'>): Category {
  if (channel === 'whatsapp') return 'service';
  const listed = (pack.channels.sms as { categories?: string[] } | undefined)?.categories;
  if (!listed || listed.includes('service')) return 'service';
  if (listed.includes('service-implicit')) return 'service-implicit';
  return (listed.find((item) => item !== 'promotional') ?? 'transactional') as Category;
}

const TAG = /^[\p{L}\p{N}][\p{L}\p{N}-]{0,29}$/u;
export const MAX_TAGS = 10;

/** Tags as people type them → lower case, spaces as "-", 1–30 letters/digits, at most 10, no repeats. Null: a tag is not valid. */
export function cleanTags(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const tag = item.trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (!TAG.test(tag)) return null;
    if (!out.includes(tag)) out.push(tag);
  }
  return out.length > MAX_TAGS ? null : out;
}

export const CONVERSATION_VIEWS = ['all', 'mine', 'unassigned'] as const;
export type ConversationView = (typeof CONVERSATION_VIEWS)[number];
export const CONVERSATION_STATES = ['open', 'closed', 'all'] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

/** The pipeline record kinds a conversation can make, and their first status. */
export const RECORD_KINDS = ['lead', 'task'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const FIRST_STATUS: Record<RecordKind, 'new' | 'open'> = { lead: 'new', task: 'open' };

/** The reasons the AI reply draft can give (put into words by the app, EN/AR/HI). */
export const DRAFT_REASONS = ['answers_question', 'brand_voice', 'window_open', 'window_closed', 'asks_detail', 'thanks'] as const;
