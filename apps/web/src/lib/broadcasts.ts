// M07-03, M07-05, M07-06: the shapes the WhatsApp broadcast / SMS campaign endpoints answer.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import type { Locale } from '@/i18n/locale-basics';

export type BroadcastChannel = 'whatsapp' | 'sms';
export type BroadcastStatus = 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export const BROADCAST_TONE: Record<BroadcastStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warning', scheduled: 'info', sending: 'warning', sent: 'success', cancelled: 'neutral', failed: 'error' };
export const broadcastStatusKey = (status: string) => `broadcasts.status.${status.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())}` as MessageKey;
export const channelKey = (channel: string) => `broadcasts.channel.${channel}` as MessageKey;
export const categoryKey = (category: string) => `broadcasts.category.${category}` as MessageKey;
export const headerTypeKey = (type: string) => `broadcasts.headerType.${type}` as MessageKey;
export const RECIPIENT_TONE: Record<string, Tone> = { queued: 'neutral', sending: 'info', sent: 'success', failed: 'error', skipped: 'warning', cancelled: 'neutral' };
export const recipientStatusKey = (status: string) => `broadcasts.recipient.${status}` as MessageKey;
export const deliveryKey = (status: string) => `broadcasts.delivery.${status}` as MessageKey;
export const reasonCodeKey = (code: string) => `broadcasts.reason.${code.replace(/_/g, '-')}` as MessageKey;

export type SmsHeader = { name: string; type: 'promotional' | 'transactional' | 'service'; dltHeaderId?: string; /** M20-03 */ registration?: { status: 'pending' | 'approved' | 'rejected'; changedAt: string; reason?: string | null; source: 'practice' | 'manual' } };
export type LocalEntityView = { status: 'not_verified' | 'verified' | 'failed'; entityName: string };

export type BroadcastOptions = {
  country: string;
  currency: string;
  timeZone: string;
  categories: { whatsapp: string[]; sms: string[] };
  brands: {
    id: string;
    name: string;
    whatsapp: { configured: boolean; numbers: { id: string; displayPhone: string; displayName: string; isDefault: boolean; quality: string; limit: string }[] };
    sms: { configured: boolean; senders: SmsHeader[]; dltEntityId: string | null; localEntity: LocalEntityView | null };
  }[];
  templates: {
    id: string;
    name: string;
    brandId: string;
    channel: BroadcastChannel;
    language: string;
    category: string;
    version: number;
    text: string | null;
    whatsappCategory: string | null;
    meta: { name: string; status: string } | null;
    dltTemplateId: string | null;
    dltText: string | null;
  }[];
  audiences: { id: string; kind: 'list' | 'segment'; name: string; brandId: string | null; memberCount: number }[];
  activity: { id: string; name: string; channel: BroadcastChannel; status: string; campaign: { id: string; name: string; status: string; brandId: string | null; segmentIds: string[] }; templateId: string | null } | null;
};

export type BroadcastSummary = {
  id: string;
  name: string;
  channel: BroadcastChannel;
  status: BroadcastStatus;
  category: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  requestedAt: string | null;
  scheduledAt: string | null;
  timeZone: string;
  estimate: CostLine[] | null;
  sent: number;
  total: number;
};

export type CostLine = { currency: string; amount: string; messages: number };
export type Breakdown = { members: number; noConsent: number; notThisBrand: number; noNumber: number; dnd: number; sender: number; template: number; optOut: number; window: number; other: number; willSend: number; moved: number };
export type Estimate = { lines: CostLine[]; unpriced: number; recipients: number; parts: number; source: 'meta_rate_card' | 'provider_rate' | 'mixed' | 'none'; rateCardSyncedAt: string | null };
export type Budget = { status: 'no_budget' | 'within' | 'over'; estimate: string; remaining: string | null; otherCurrencies: string[]; currency: string; budget: string | null; campaign: { id: string; name: string } | null };
export type ComplianceSummary = { total: number; allow: number; warn: number; block: number; reasons: { code: string; outcome: string; count: number; text: Record<Locale, string> }[] } | null;
export type Progress = {
  total: number;
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  skipped: number;
  cancelled: number;
  moved: number;
  delivered: number;
  read: number;
  undelivered: number;
  clicked: number;
  replied: number;
  optedOut: number;
  nextDue: string | null;
};

export type Broadcast = {
  id: string;
  name: string;
  channel: BroadcastChannel;
  status: BroadcastStatus;
  category: string;
  language: string;
  country: string;
  currency: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  activity: { id: string; name: string } | null;
  template: { id: string; name: string; version: number; approved: boolean; meta: { name: string; status: string; category: string; hasOptOutButton: boolean } | null; dlt: { templateId: string | null; text: string | null } };
  number: { id: string; displayPhone: string; limit: string } | null;
  sender: string | null;
  senderType: string | null;
  localEntity: LocalEntityView | null;
  audience: { id: string; name: string | null; kind: string | null };
  offer: Record<string, string>;
  preview: { text: string; optOutAdded: boolean } | null;
  requestedAt: string | null;
  scheduledAt: string | null;
  scheduledLocal: string | null;
  timeZone: string;
  sendNow: boolean;
  breakdown: Breakdown | null;
  compliance: ComplianceSummary;
  estimate: Estimate | null;
  budget: Budget | null;
  window: { moved: number; first: string; last: string; firstLocal: string; timeZone: string; start: string | null; end: string | null } | null;
  progress: Progress;
  startedAt: string | null;
  finishedAt: string | null;
  failure: string | null;
  waitingForCampaign: boolean;
  createdBy: string;
  createdAt: string;
  can: { edit: boolean; schedule: boolean; cancel: boolean; seeNumbers: boolean; export: boolean };
};

export type BroadcastRecipient = {
  id: string;
  phone: string;
  country: string;
  status: string;
  reason: string | null;
  dueAt: string;
  moved: boolean;
  sentAt: string | null;
  attempts: number;
  delivery: string | null;
  clicked: boolean;
  replied: boolean;
  optedOut: boolean;
  parts: number | null;
  cost: { amount: string; currency: string } | null;
};

export type BroadcastReport = {
  id: string;
  name: string;
  channel: BroadcastChannel;
  status: BroadcastStatus;
  stats: Progress;
  reasons: { status: string; reason: string; count: number }[];
  estimate: Estimate | null;
  actual: CostLine[];
  spend: { id: string; amount: string; currency: string; date: string } | null;
};

export type RateCard = { source: string | null; syncedAt: string | null; liveAllowed: boolean; items: { country: string; category: string; price: string; currency: string; effectiveFrom: string }[] };

/**
 * A message price or total exactly as the API gives it (4 decimals for per-message prices), the
 * code always visible, digits grouped; trailing zeros past two decimals dropped. Never a float.
 */
export function messageMoney(amount: string, currency: string): string {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) return `${currency} ${amount}`;
  const [, minus = '', whole = '0', fraction = ''] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const kept = fraction.padEnd(2, '0').replace(/(\d{2}\d*?)0+$/, '$1');
  return `${currency} ${minus}${grouped}.${kept}`;
}
