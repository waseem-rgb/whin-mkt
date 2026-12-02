// M04-01, M04-04, M04-06: what the campaign screens share — types, status tones and message keys.
import type { Tone } from '@whinora/whin-ui';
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
export const EVENTS = ['created', 'updated', 'submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'returned_to_draft', 'reapproval_requested', 'cleared_within_rules', 'changed_within_rules', 'paused', 'resumed', 'completed', 'archived', 'started', 'ended'];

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
