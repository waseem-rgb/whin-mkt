// M07-07: the shapes the push endpoints answer (Settings › Channels › Push, pushes and their report).
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type PushPromptWords = { title?: string; text?: string };

export type PushSettings = {
  brand: { id: string; name: string };
  configured: boolean;
  siteKey: string | null;
  mode: 'mock' | 'live';
  liveAllowed: boolean;
  web: { publicKey: string | null; subject: string | null; createdAt: string | null };
  fcm: { projectId: string | null; keyEnding: string | null; clientEmail?: string | null };
  apns: { keyId: string | null; teamId: string | null; bundleId: string | null; keyEnding: string | null; environment?: 'sandbox' | 'production' };
  prompt: Partial<Record<'en' | 'ar' | 'hi', PushPromptWords>>;
  subscribers: { active: number; unsubscribed: number };
  subscribeUrl: string | null;
};

export type PushStatus = 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled';
export const PUSH_TONE: Record<PushStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warning', scheduled: 'info', sending: 'warning', sent: 'success', cancelled: 'neutral' };
export const DELIVERY_TONE: Record<string, Tone> = { queued: 'neutral', sending: 'info', sent: 'info', delivered: 'success', failed: 'error', skipped: 'warning', cancelled: 'neutral' };
export const pushStatusKey = (status: string) => `push.status.${status.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())}` as MessageKey;
export const deliveryStatusKey = (status: string) => `push.delivery.${status}` as MessageKey;
export const pushCategoryKey = (category: string) => `push.category.${category}` as MessageKey;
export const pushReasonKey = (code: string) => `push.reason.${code.replace(/_/g, '-')}` as MessageKey;

export type PushSummary = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  status: PushStatus;
  category: string;
  title: string;
  scheduledAt: string | null;
  timeZone: string;
  total: number;
  sent: number;
  delivered: number;
  clicked: number;
};

export type PushBreakdown = { members: number; notSubscribed: number; noConsent: number; blocked: number; subscribers: number; willSend: number; moved: number };
export type PushStats = {
  total: number;
  queued: number;
  sending: number;
  sent: number;
  delivered: number;
  clicked: number;
  failed: number;
  skipped: number;
  cancelled: number;
  moved: number;
  deliveryRate: string | null;
  clickRate: string | null;
};

export type PushSend = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  category: string;
  title: string;
  body: string;
  link: string | null;
  icon: string | null;
  language: string;
  audience: { id: string; name: string | null };
  status: PushStatus;
  requestedAt: string | null;
  scheduledAt: string | null;
  timeZone: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string;
  configured: boolean;
  mode: 'mock' | 'live';
  breakdown: PushBreakdown | null;
  compliance: { total: number; allow: number; warn: number; block: number; reasons: { code: string; outcome: string; count: number; text: Record<string, string> }[] } | null;
  firstAt: string | null;
  stats: PushStats;
  can: { edit: boolean; schedule: boolean; cancel: boolean; export: boolean; simulate: boolean };
};

export type PushOptions = {
  country: string;
  timeZone: string;
  categories: string[];
  brands: { id: string; name: string; configured: boolean; subscribers: number }[];
  audiences: { id: string; name: string; kind: string; brandId: string | null }[];
};

export type PushDelivery = {
  id: string;
  contact: string;
  contactId: string | null;
  platform: string;
  status: string;
  reason: string | null;
  dueAt: string;
  moved: boolean;
  sentAt: string | null;
  deliveredAt: string | null;
  clickedAt: string | null;
};

export type PushPrompt = { brand: string; company: string; language: 'en' | 'ar' | 'hi'; title: string; text: string; vapidPublicKey: string; mode: 'mock' | 'live' };
