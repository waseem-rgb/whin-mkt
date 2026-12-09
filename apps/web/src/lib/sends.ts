// M06-03, M06-04: the shapes the email send and suppression endpoints answer.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type SendStatus = 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export const SEND_TONE: Record<SendStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warning', scheduled: 'info', sending: 'warning', sent: 'success', cancelled: 'neutral', failed: 'error' };
export const sendStatusKey = (status: string) => `sends.status.${status.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())}` as MessageKey;

export type Breakdown = { members: number; noConsent: number; suppressed: number; sandbox: number; unreachable: number; willSend: number };

export type SendOptions = {
  timeZone: string;
  brands: { id: string; name: string; configured: boolean; sandbox: boolean; domains: { id: string; domain: string; status: 'pending' | 'verified' | 'failed' }[] }[];
  templates: { id: string; name: string; brandId: string; language: string; category: string; version: number; subject: string; preheader: string; blocks: boolean }[];
  audiences: { id: string; kind: 'list' | 'segment'; name: string; brandId: string | null; memberCount: number }[];
  team: { id: string; name: string; email: string }[];
  activity: { id: string; name: string; status: string; startsAt: string; campaign: { id: string; name: string; status: string; brandId: string | null; segmentIds: string[] }; templateId: string | null; templateVersion: number | null } | null;
};

export type SendSummary = {
  id: string;
  name: string;
  status: SendStatus;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  activity: { id: string; name: string } | null;
  scheduledAt: string | null;
  timeZone: string;
  sent: number;
  total: number;
};

export type Progress = {
  total: number;
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  skipped: number;
  cancelled: number;
  delivered: number;
  bounced: number;
  opened: number;
  clicked: number;
  complained: number;
  unsubscribed: number;
  nextDue: string | null;
};

export type Send = {
  id: string;
  name: string;
  status: SendStatus;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  activity: { id: string; name: string } | null;
  template: { id: string; name: string; version: number; approved: boolean; language: string; category: string };
  from: { domainId: string; domain: string; local: string; name: string; address: string };
  replyTo: string | null;
  audience: { id: string; name: string; kind: 'list' | 'segment' };
  offer: Partial<Record<'offer_code' | 'offer_end_date' | 'store_link', string>>;
  subject: string;
  preheader: string;
  scheduledAt: string | null;
  scheduledLocal: string | null;
  timeZone: string;
  sendNow: boolean;
  sto: boolean;
  breakdown: Breakdown | null;
  progress: Progress;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  failure: string | null;
  /** WD-39: the campaign is not Scheduled/Running, so the send waits. */
  waitingForCampaign?: boolean;
  createdBy: string;
  createdAt: string;
  can: { edit: boolean; schedule: boolean; cancel: boolean; test: boolean; seeAddresses: boolean };
};

export type SendMessage = { id: string; email: string; status: string; reason: string | null; dueAt: string; sentAt: string | null; attempts: number; outcome: string | null; opened: boolean; clicked: boolean };
export const MESSAGE_TONE: Record<string, Tone> = { queued: 'neutral', sending: 'info', sent: 'success', failed: 'error', skipped: 'warning', cancelled: 'neutral' };
export const messageStatusKey = (status: string) => `sends.message.${status}` as MessageKey;

export const SUPPRESSION_REASONS = ['hard_bounce', 'soft_bounce_repeated', 'complaint', 'unsubscribe', 'manual'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];
export const suppressionReasonKey = (reason: string) => `sends.suppression.reason.${reason.replace(/_/g, '-')}` as MessageKey;
export const suppressionSourceKey = (source: string) => `sends.suppression.source.${source.replace(/_/g, '-')}` as MessageKey;
export const SUPPRESSION_TONE: Record<string, Tone> = { hard_bounce: 'error', soft_bounce_repeated: 'warning', complaint: 'error', unsubscribe: 'neutral', manual: 'info' };

export type Suppression = {
  id: string;
  email: string;
  reason: SuppressionReason;
  source: string;
  provider: string | null;
  brand: { id: string; name: string } | null;
  note: string | null;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: string | null;
  liftReason: string | null;
  contactId: string | null;
};
export type SuppressionPage = { items: Suppression[]; next: string | null; counts: Partial<Record<SuppressionReason, number>>; can: { add: boolean; lift: boolean; export: boolean; search: boolean } };

/** A message outcome (delivered, soft_bounced…) → its word. */
export const outcomeKey = (outcome: string) => `sends.outcome.${outcome.replace(/_/g, '-')}` as MessageKey;

/** A gate or API reason code → the sentence key (unknown codes show as they are). */
export const reasonKey = (code: string) => `sends.reason.${code.replace(/^compliance:/, 'compliance.').replace(/_/g, '-')}` as MessageKey;
