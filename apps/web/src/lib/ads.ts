// M13-01 / M13-02: what the Ads screens read from the API (/v1/ads/*): the connected ad accounts and
// their syncs, the ad campaigns with spend and results (and the WHIN campaign each one is mapped to),
// and the ad audiences made from segments.
import type { Tone } from '@whinora/whin-ui';

export const AD_PLATFORMS = ['google', 'meta', 'linkedin'] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

/** Codes in message keys use dashes (needs_reconnect → needs-reconnect). */
export const codePart = (code: string) => code.replaceAll('_', '-');

export type AccountState = 'connected' | 'expiring' | 'needs_reconnect' | 'disconnected';
export const ACCOUNT_TONES: Record<AccountState, Tone> = { connected: 'success', expiring: 'warning', needs_reconnect: 'error', disconnected: 'neutral' };
export type SyncStatus = 'never' | 'ok' | 'failed';
export const SYNC_TONES: Record<SyncStatus, Tone> = { never: 'neutral', ok: 'success', failed: 'error' };

export type AdAccount = {
  id: string;
  brand: { id: string; name: string };
  platform: AdPlatform;
  mode: 'mock' | 'live';
  externalId: string;
  name: string;
  currency: string;
  status: 'connected' | 'needs_reconnect' | 'disconnected';
  state: AccountState;
  statusReason: string | null;
  tokenExpiresAt: string | null;
  refreshes: boolean;
  scopes: string[];
  sync: { status: SyncStatus; error: string | null; warnings: string[]; lastSyncAt: string | null; lastSyncDay: string | null };
  campaigns: number;
  /** Null without budget:view. */
  spend30: string | null;
  connectedBy: string;
  connectedAt: string;
  sample: boolean;
};

export type SyncRun = { id: string; trigger: 'daily' | 'manual' | 'connect'; at: string; status: 'ok' | 'failed'; error: string | null; from: string | null; to: string | null; campaigns: number; days: number; spendPosted: number; notPosted: number; warnings: string[] };

export type AccountDetail = AdAccount & { canConnect: boolean; runs: SyncRun[] };

export type AccountsAnswer = {
  items: AdAccount[];
  brands: { id: string; name: string }[];
  platforms: { platform: AdPlatform; scopes: string[]; refreshes: boolean; lookalike: string | null }[];
  warningDays: number;
  canConnect: boolean;
  canSeeSpend: boolean;
};

export type MockConsent = { platform: AdPlatform; appName: string; scopes: string[]; login: string; reconnect: boolean };

export type Grant = {
  id: string;
  platform: AdPlatform;
  brand: { id: string; name: string };
  expiresAt: string;
  companyCurrency: string;
  choices: { externalId: string; name: string; currency: string; connected: boolean; otherCurrency: boolean }[];
};

export type AdCampaign = {
  id: string;
  account: { id: string; name: string; platform: AdPlatform; status: string };
  brand: { id: string; name: string };
  externalId: string;
  name: string;
  objective: string;
  platformStatus: 'active' | 'paused' | 'removed';
  resultType: 'leads' | 'conversions' | 'clicks';
  campaign: { id: string; name: string } | null;
  error: string | null;
  lastSyncedAt: string | null;
  currency: string;
  spend: string | null;
  impressions: number;
  clicks: number;
  results: number;
  costPerResult: string | null;
  options: { id: string; name: string }[];
};

export type CampaignsAnswer = { from: string; to: string; canMap: boolean; canSeeSpend: boolean; items: AdCampaign[] };
export type CampaignDetail = AdCampaign & { from: string; to: string; canMap: boolean; days: { day: string; spend: string | null; impressions: number; clicks: number; results: number }[] };

export type AudienceStatus = 'ready' | 'failed' | 'removed';
export const AUDIENCE_TONES: Record<AudienceStatus, Tone> = { ready: 'success', failed: 'error', removed: 'neutral' };

export type Audience = {
  id: string;
  kind: 'customer_list' | 'lookalike';
  name: string;
  account: { id: string; name: string; platform: AdPlatform; status: string };
  brand: { id: string; name: string };
  segment: { id: string; name: string; kind: string } | null;
  source: { id: string; name: string } | null;
  lookalike: { country: string; percent: number; kind: string } | null;
  platformAudienceId: string | null;
  status: AudienceStatus;
  autoRefresh: boolean;
  members: number;
  excludedNoConsent: number;
  excludedNoIdentifier: number;
  pendingRemovals: number;
  platformSize: number;
  lastError: string | null;
  lastRefreshedAt: string | null;
  createdBy: string;
  createdAt: string;
  canEdit: boolean;
  canLookalike: boolean;
  sample: boolean;
};

export type AudienceDetail = Audience & {
  lookalikes: string[];
  log: { at: string; kind: string; trigger: string; added: number; removed: number; error: string | null }[];
  result?: { added: number; removed: number; error: string | null };
};

export type AudiencesAnswer = {
  items: Audience[];
  canEdit: boolean;
  consentRule: { requires: string[]; identifiers: { email: string[]; phone: string[] } };
  accounts: { id: string; name: string; platform: AdPlatform; brand: { id: string; name: string }; lookalike: { kind: string; percents: number[] } | null; identifiers: string[] }[];
  segments: { id: string; name: string; kind: string; brandId: string | null }[];
};
