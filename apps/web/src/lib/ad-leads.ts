// M08-06 / M08-08: the shapes of Settings › Ad lead forms (connections, their health and mapping)
// and the missed-call numbers, as the API sends them.
import type { Tone } from '@whinora/whin-ui';

export const AD_PLATFORMS = ['meta', 'google', 'linkedin'] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export const AD_LEAD_FIELDS = ['name', 'firstName', 'lastName', 'email', 'phone', 'whatsapp', 'city', 'company', 'need', 'budget', 'urgency', 'message'] as const;
export const CONSENT_PURPOSES = ['email', 'whatsapp', 'sms', 'calls'] as const;
export const HEALTHS = ['healthy', 'waiting', 'error', 'paused'] as const;
export type Health = (typeof HEALTHS)[number];
export const HEALTH_TONE: Record<Health, Tone> = { healthy: 'success', waiting: 'info', error: 'error', paused: 'neutral' };
export const CALLBACKS = ['off', 'sms', 'whatsapp'] as const;
export const CALL_BASES = ['service_reply_only', 'none'] as const;

export type AdConnection = {
  id: string;
  brand: { id: string; name: string };
  platform: AdPlatform;
  name: string;
  mode: 'mock' | 'live';
  status: 'active' | 'paused';
  accountRef: string;
  secretLast4: string;
  hasVerifyToken: boolean;
  mapping: Record<string, string>;
  consentMap: Record<string, string[]>;
  campaign: { id: string; name: string } | null;
  received: number;
  lastLeadAt: string | null;
  lastError: { code: string; at: string | null } | null;
  /** CW-3: posts refused for a bad signature (they do not change the health). */
  signatureFailures?: { count: number; lastAt: string | null };
  lastPolledAt: string | null;
  health: Health;
  url: string;
  createdBy: string;
  createdAt: string;
};

export type AdLogEntry = { id: string; kind: 'lead' | 'error' | 'poll'; via: 'webhook' | 'poll' | 'test'; platformLeadId: string | null; leadId: string | null; outcome: string; ad: Record<string, string> | null; consents: number; at: string };

export type AdConnectionDetail = AdConnection & { errors24h: number; log: AdLogEntry[]; canEdit: boolean; canTest: boolean; preview: AdPreview | null };

export type AdPreview = {
  platformFields: { name: string; example: string }[];
  mapped: Record<string, string>;
  consents: { key: string; text: string; ticked: boolean; purposes: string[]; recorded: boolean }[];
  ad: Record<string, string>;
};

export type IngestCounts = { received: number; created: number; updated: number; repeat: number; held: number; errors: number };

export type MissedCallNumber = {
  id: string;
  brand: { id: string; name: string };
  name: string;
  number: string;
  provider: string;
  status: 'active' | 'paused';
  basis: (typeof CALL_BASES)[number];
  callback: (typeof CALLBACKS)[number];
  secretLast4: string;
  received: number;
  lastCallAt: string | null;
  url: string;
  calls: { id: string; from: string; leadId: string | null; outcome: string; callback: string | null; at: string }[];
};

/** "ad_leads_live_off" → "ad-leads-live-off" (message keys use hyphens). */
export const codeKey = (code: string) => code.replace(/_/g, '-');
