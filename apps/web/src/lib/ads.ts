// M13-01 / M13-02: what the Ads screens read from the API (/v1/ads/*): the connected ad accounts and
// their syncs, the ad campaigns with spend and results (and the WHIN campaign each one is mapped to),
// and the ad audiences made from segments.
import type { Tone } from '@whinora/whin-ui';

export const AD_PLATFORMS = ['google', 'meta', 'linkedin', 'tiktok'] as const;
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

/** CW5: a hand-made spend entry that left synced days of the account out of budgets (WD-183). */
export type LeftOutBy = { id: string; date: string; vendor: string; amount: string | null; currency: string; why: 'line' | 'campaign' | 'account'; months: string[] };
export type AccountDetail = AdAccount & { canConnect: boolean; runs: SyncRun[]; leftOutBy?: LeftOutBy[] };

export type AccountsAnswer = {
  items: AdAccount[];
  brands: { id: string; name: string }[];
  platforms: { platform: AdPlatform; scopes: string[]; refreshes: boolean; lookalike: string | null }[];
  /** M20-08: what a live connection needs. */
  live?: { pilot: boolean; liveSending: boolean; platforms: { platform: AdPlatform; keysPresent: boolean }[] };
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
  /** M20-08: Google video campaigns run on YouTube. */
  channel?: 'youtube' | null;
  platformStatus: 'active' | 'paused' | 'removed';
  resultType: 'leads' | 'conversions' | 'clicks';
  campaign: { id: string; name: string } | null;
  error: string | null;
  lastSyncedAt: string | null;
  currency: string;
  spend: string | null;
  /** CW9: spend of days left out of budgets (a bill entered by hand). */
  spendLeftOut?: string | null;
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

// ------------------------------------------------------------ M13-03 offline conversions

export const CONVERSION_EVENTS = ['lead', 'qualified', 'won', 'paid'] as const;
export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];
export type ConversionStatus = 'pending' | 'sent' | 'failed' | 'skipped';
export const CONVERSION_TONES: Record<ConversionStatus, Tone> = { pending: 'info', sent: 'success', failed: 'error', skipped: 'neutral' };
export type UploadStatus = 'ok' | 'partly' | 'failed';
export const UPLOAD_TONES: Record<UploadStatus, Tone> = { ok: 'success', partly: 'warning', failed: 'error' };

type AccountRef = { id: string; name: string; platform: AdPlatform };

export type ConversionAccount = AccountRef & {
  brand: { id: string; name: string };
  state: AccountState;
  api: string;
  enabled: boolean;
  sendEvents: ConversionEvent[];
  eventNames: Record<ConversionEvent, string>;
  windowDays: number;
  failingUploads: number;
  updatedBy: string | null;
  updatedAt: string | null;
  last30: { sent: number; failed: number; pending: number; skipped: number };
};

export type ConversionUpload = { id: string; account: AccountRef; at: string; trigger: 'auto' | 'manual' | 'retry'; status: UploadStatus; sent: number; failed: number; skipped: number; duplicates: number; error: string | null };

export type ConversionItem = {
  id: string;
  account: AccountRef;
  lead: { id: string; title: string };
  event: ConversionEvent;
  eventId: string;
  occurredAt: string;
  /** Null without budget:view. */
  value: string | null;
  currency: string | null;
  status: ConversionStatus;
  reason: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  matchedWith: string[];
  sentAt: string | null;
};

export type ConversionsAnswer = { canManage: boolean; financeLinked: boolean; events: ConversionEvent[]; accounts: ConversionAccount[]; uploads: ConversionUpload[]; items: ConversionItem[] };

// ------------------------------------------------------------ M13-04 pacing

export type PacingSettings = { mode: 'suggest' | 'act'; maxChangePercent: number; maxChangesPerDay: number; updatedBy: string | null; updatedAt: string | null };
export type PacingCap = { kind: 'campaign' | 'line'; label: string; remaining: string; daysLeft: number | null };
export type PacedCampaign = {
  id: string;
  name: string;
  account: AccountRef;
  whinCampaign: { id: string; name: string } | null;
  platformStatus: string;
  active: boolean;
  currency: string;
  dailyBudget: string | null;
  averageSpend: string;
  results7: number;
  caps: PacingCap[];
  note: 'not_mapped' | 'other_currency' | 'account_not_connected' | 'no_cap' | 'paused' | null;
};
export type ChangeStatus = 'suggested' | 'applied' | 'dismissed' | 'undone' | 'refused' | 'outdated';
export const CHANGE_TONES: Record<ChangeStatus, Tone> = { suggested: 'info', applied: 'success', dismissed: 'neutral', undone: 'neutral', refused: 'error', outdated: 'neutral' };
export type BudgetChange = {
  id: string;
  status: ChangeStatus;
  adCampaign: { id: string; name: string; account: string; platform: AdPlatform };
  before: string;
  after: string;
  currency: string;
  direction: 'raise' | 'lower';
  reasons: { code: string; params?: Record<string, string | number> }[];
  confidence: string | null;
  refusedCode: string | null;
  madeBy: 'agent' | 'person';
  by: string;
  appliedAt: string | null;
  undoneAt: string | null;
  undoneBy: string | null;
  undoOf: string | null;
  createdAt: string;
};
export type PacingCheck = { id: string; day: string; trigger: 'daily' | 'manual'; mode: 'suggest' | 'act'; status: 'done' | 'skipped' | 'held'; outcomeCode: string | null; campaigns: number; suggestions: number; applied: number; by: string; at: string };
export type PacingAnswer = {
  today: string;
  currency: string;
  settings: PacingSettings;
  agent: { enabled: boolean; autonomy: string; dailyActions: number };
  canEditSettings: boolean;
  canChange: boolean;
  canCheck: boolean;
  latestCheck: PacingCheck | null;
  campaigns: PacedCampaign[];
  changes: BudgetChange[];
};
