// M04-01, M04-04, M04-06: what the campaign screens share — types, status tones and message keys.
import type { Hue, Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { keyPart } from './plans';

export const CAMPAIGN_STATUSES = ['draft', 'awaiting_approval', 'scheduled', 'running', 'paused', 'completed', 'archived'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const OBJECTIVES = ['awareness', 'leads', 'sales', 'retention', 'event', 'other'] as const;
/** The record page's tabs (M04-01). */
export const RECORD_TABS = ['activities', 'abTests', 'audience', 'assets', 'log'] as const;
export type RecordTab = (typeof RECORD_TABS)[number];
export const MOVES = ['pause', 'resume', 'complete', 'archive'] as const;
export type Move = (typeof MOVES)[number];

export const CAMPAIGN_TONE: Record<CampaignStatus, Tone> = {
  draft: 'neutral',
  awaiting_approval: 'warning',
  scheduled: 'info',
  running: 'success',
  paused: 'warning',
  completed: 'neutral',
  archived: 'neutral',
};

export const campaignStatusKey = (status: string) => `campaigns.status.${keyPart(status)}` as MessageKey;
export const objectiveKey = (objective: string) => `campaigns.objective.${objective}` as MessageKey;
export const roiSourceKey = (source: string) => `campaigns.roiSource.${keyPart(source)}` as MessageKey;
export const eventKey = (event: string) => `campaigns.event.${keyPart(event)}` as MessageKey;
export const EVENTS = ['created', 'updated', 'submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'returned_to_draft', 'reapproval_requested', 'cleared_within_rules', 'changed_within_rules', 'paused', 'resumed', 'completed', 'archived', 'started', 'ended', 'activity_added', 'activity_changed', 'activity_removed', 'activities_moved'];

export type CampaignSummary = {
  id: string;
  name: string;
  status: CampaignStatus;
  brandId: string | null;
  brandName: string | null;
  planId: string | null;
  planName: string | null;
  goalId: string | null;
  slotId: string | null;
  segmentIds: string[];
  channels: string[];
  startsOn: string | null;
  endsOn: string | null;
  budget: string | null;
  currency: string;
  owner: { id: string; name: string };
  ownerName: string;
  sample: boolean;
  updatedAt: string;
  spent: string | null;
  committed: string | null;
  leads: number | null;
  revenue: string | null;
  roi: string | null;
  roiSource: 'estimated_mkt_purchases' | 'not_tracked' | 'no_spend_yet' | 'no_revenue_yet';
  /** M04-02: where Spent and Leads come from; the activities' reach and clicks. */
  spentSource: 'activities' | 'budget_line' | null;
  leadsSource: 'activities' | 'lead_source' | null;
  reach: number | null;
  clicks: number | null;
  activityCount: number;
};

export type Slot = { slotId: string; name: string; channel: string; period: string; amount: string; used: string; remaining: string };

export type Campaign = CampaignSummary & {
  objective: string;
  goal: { id: string; metric: string; label: string | null; target: string } | null;
  slot: Slot | null;
  segments: { id: string; name: string; kind: string }[];
  message: string;
  leadSource: string | null;
  version: number;
  approvedVersion: number | null;
  approval: { mode: 'inbox' | 'within_rules'; by: { id: string; name: string } | null; at: string } | null;
  inboxRequestId: string | null;
  timeZone: string;
  today: string;
  numberFormat: string;
  can: { edit: boolean; submit: boolean; moves: Move[] };
};

export type CampaignOptions = {
  currency: string;
  timeZone: string;
  today: string;
  numberFormat: string;
  channels: string[];
  plans: { id: string; name: string; status: string; brandId: string | null; goals: { id: string; metric: string; label: string | null; target: string }[]; slots: Slot[] }[];
  segments: { id: string; kind: 'list' | 'segment'; name: string; memberCount: number }[];
  brands: { id: string; name: string }[];
  brandRequired: boolean;
};

export type Audience = { total: number; reachable: number; leftOut: number; segments: { id: string; name: string; kind: string; total: number; reachable: number }[] };
export type CampaignQuery = { q?: string; status?: string; channel?: string; brand?: string; plan?: string; owner?: string; from?: string; to?: string };
export const QUERY_KEYS = ['q', 'status', 'channel', 'brand', 'plan', 'owner', 'from', 'to'] as const;
export type SavedView = { id: string; name: string; query: CampaignQuery; shared: boolean; mine: boolean };
export type ApprovalRules = { always: boolean; maxAudience: number | null; maxBudget: string | null; currency: string; can: { edit: boolean } };

export function queryString(query: CampaignQuery): string {
  const params = new URLSearchParams();
  for (const key of QUERY_KEYS) if (query[key]) params.set(key, query[key]!);
  const text = params.toString();
  return text ? `?${text}` : '';
}

// ------------------------------------------------------------ M04-02: activities

export const ACTIVITY_TYPES = ['email', 'whatsapp', 'sms', 'push', 'social', 'ad', 'landing_page', 'event'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const ACTIVITY_STATUSES = ['draft', 'scheduled', 'running', 'completed', 'cancelled'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export const ACTIVITY_TONE: Record<ActivityStatus, Tone> = { draft: 'neutral', scheduled: 'info', running: 'success', completed: 'neutral', cancelled: 'neutral' };
/** Each channel's hue on the calendar (with its name always written: never colour alone). */
export const ACTIVITY_HUE: Record<ActivityType, Hue> = { email: 'blue', whatsapp: 'green', sms: 'teal', push: 'violet', social: 'rose', ad: 'amber', landing_page: 'indigo', event: 'slate' };
export const activityTypeKey = (type: string) => `campaigns.activityType.${keyPart(type)}` as MessageKey;
export const activityStatusKey = (status: string) => `campaigns.activityStatus.${keyPart(status)}` as MessageKey;
export type Utm = { source: string; medium: string; campaign: string; content: string };

export type Activity = {
  id: string;
  campaignId: string;
  type: ActivityType;
  name: string;
  status: ActivityStatus;
  /** Wall-clock time in the company's time zone: "2026-12-05T10:30". */
  startsAt: string;
  endsAt: string;
  owner: { id: string; name: string };
  cost: string | null;
  destinationUrl: string | null;
  utm: Utm;
  utmCustom: boolean;
  trackedUrl: string | null;
  reach: number | null;
  clicks: number | null;
  leads: number | null;
  resultNote: string;
  messaging: boolean;
  sample: boolean;
  updatedAt: string;
};

export type ActivityTotals = { count: number; cost: string | null; reach: number | null; clicks: number | null; leads: number | null };

export type ActivitiesPage = {
  currency: string;
  timeZone: string;
  today: string;
  numberFormat: string;
  campaign: { id: string; name: string; status: CampaignStatus; channels: string[]; startsOn: string | null; endsOn: string | null; budget: string | null };
  items: Activity[];
  totals: ActivityTotals;
  owners: { id: string; name: string }[];
  can: { edit: boolean; results: boolean };
};

/** The campaign channel a messaging activity needs on its campaign. */
export const MESSAGING_CHANNEL: Partial<Record<ActivityType, string>> = { email: 'email', whatsapp: 'whatsapp', sms: 'sms', push: 'push' };
