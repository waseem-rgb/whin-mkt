// M08-05 / M08-09: the lead inbox, the pipeline board and a lead's page, as the API sends them.
import type { Tone } from '@whinora/whin-ui';

export const COLUMNS = ['new', 'mql', 'sql', 'accepted', 'won', 'lost', 'rejected'] as const;
export type Column = (typeof COLUMNS)[number];
export const ACTIONS = ['hand_off', 'accept', 'reject', 'won', 'lost', 'mark_mql'] as const;
export type Action = (typeof ACTIONS)[number];
export const CONTACT_KINDS = ['call', 'email', 'whatsapp', 'sms', 'meeting', 'other'] as const;
/** Sources wired now; the others are registered seams (shown in filters and rules, marked "coming"). */
export const WIRED_SOURCES = ['form', 'webhook', 'zapier', 'make', 'csv', 'whatsapp', 'conversation', 'score', 'manual', /* M08-06, M08-08 */ 'ad_meta', 'ad_google', 'ad_linkedin', 'click_to_whatsapp', 'missed_call', /* M18-02 */ 'business_finder', /* M08-07 */ 'site_indiamart', 'site_justdial', 'site_sulekha', 'site_ninetynineacres', 'site_magicbricks', 'site_housing', 'site_bayut', 'site_propertyfinder', 'site_dubizzle', 'directory', /* M12-03 */ 'social', /* M20-09 */ 'voice_ivr'] as const;
export const SLA_STATES = ['running', 'due_soon', 'breached', 'met', 'none'] as const;
export type SlaState = (typeof SLA_STATES)[number];
export const BASES = ['consent', 'consent_pending', 'service_reply_only'] as const;
export const REPLY_CHANNELS = ['email', 'whatsapp', 'sms'] as const;

export const COLUMN_TONE: Record<Column, Tone> = { new: 'info', mql: 'info', sql: 'warning', accepted: 'success', won: 'success', lost: 'neutral', rejected: 'error' };
export const SLA_TONE: Record<SlaState, Tone> = { running: 'info', due_soon: 'warning', breached: 'error', met: 'success', none: 'neutral' };
export const REPLY_TONE: Record<string, Tone> = { sent: 'success', queued: 'info', sending: 'info', blocked: 'warning', failed: 'error', skipped: 'neutral' };

/** M18-06: the lead quality check. */
export type LeadQuality = { grade: 'A' | 'B' | 'C' | 'D'; score: number; checks: { id: string; result: 'pass' | 'warn' | 'fail' | 'info'; reason: string }[]; checkedAt: string | null; review: 'pending' | 'approved' | 'junk' | null; reviewedByName: string | null; reviewedAt: string | null };

export type LeadItem = {
  id: string;
  title: string;
  brand: { id: string; name: string };
  contact: { id: string | null; name: string; email: string | null; phone: string | null; city: string | null } | null;
  column: Column;
  stage: 'new' | 'mql' | 'sql';
  status: string;
  salesStatus: 'pending' | 'accepted' | 'rejected' | null;
  reason: string | null;
  owner: { id: string; name: string } | null;
  source: string;
  channel: string | null;
  campaign: { id: string; name: string } | null;
  consentBasis: string;
  score: number;
  quality: LeadQuality | null;
  mql: boolean;
  system: 'built_in' | 'crm';
  crm: { id: string | null; status: string | null; error: string | null; syncedAt: string | null } | null;
  sla: { state: SlaState; minutesLeft: number | null; dueAt: string | null; alerted: boolean };
  autoReply: { status: string; channel: string | null; at: string | null } | null;
  line: { text: string; need: string | null; budget: string | null; urgency: string | null } | null;
  createdAt: string;
  lastActivityAt: string | null;
};

export type LeadList = { items: LeadItem[]; more: boolean; counts: { open: number; breached: number; mine: number; unassigned: number }; masked: boolean; canEdit: boolean };
export type LeadBoard = { columns: Record<Column, LeadItem[]>; totals: Record<Column, number>; order: Column[]; masked: boolean; canEdit: boolean };

export type TimelineEvent = { id: string; type: string; data: Record<string, unknown>; by: string | null; at: string };

export type LeadDetail = LeadItem & {
  utm: Record<string, string>;
  /** M08-06 / M08-08: the ad that brought the lead (platform, campaign, ad set, ad, form; CTWA headline). */
  ad?: Record<string, string> | null;
  details: Record<string, string>;
  handedBy: string | null;
  mqlAt: string | null;
  sqlAt: string | null;
  acceptedAt: string | null;
  contactedAt: string | null;
  closedAt: string | null;
  autoReply: (LeadItem['autoReply'] & { template: string | null; reasons: { code: string; message?: string }[]; failure: string | null }) | null;
  summary: { text: string; at: string } | null;
  history: { before: number; after: number; trigger: string; becameMql: boolean; at: string }[];
  timeline: TimelineEvent[];
  actions: Action[];
  crmLink: { connected: boolean; mock: boolean };
  /** M08-10: the amount entered on Won (exact decimal text), and the company's currency for the Won box. */
  won?: { amount: string; currency: string } | null;
  companyCurrency?: string;
  masked: boolean;
  canEdit: boolean;
};

export type OwnerRule = {
  id: string;
  name: string;
  match: { brandIds?: string[]; countries?: string[]; cities?: string[]; sources?: string[] };
  assign: { kind: 'user'; userId: string } | { kind: 'round_robin'; userIds: string[] };
};
export type SlaSettings = { default: number; stage?: Partial<Record<'new' | 'mql' | 'sql', number>>; source?: Record<string, number> };
export type AutoHandoff = { enabled: boolean; conditions: { field: 'source' | 'brand' | 'consent_basis' | 'country'; values: string[] }[] };

export type PipelineSettings = {
  ownerRules: OwnerRule[];
  fallbackOwnerId: string | null;
  sla: SlaSettings;
  autoHandoff: AutoHandoff;
  whatsappLeadBrands: string[];
  members: { id: string; name: string; role: string }[];
  brands: { id: string; name: string }[];
  sources: string[];
  updatedBy: string | null;
  updatedAt: string | null;
  canEdit: boolean;
};

export type LeadSource = {
  id: string;
  brand: { id: string; name: string };
  kind: 'webhook' | 'zapier' | 'make';
  name: string;
  status: 'active' | 'paused';
  secretLast4: string;
  apiKeyLast4: string | null;
  mapping: Record<string, string>;
  defaultBasis: string;
  campaignId: string | null;
  received: number;
  lastReceivedAt: string | null;
  url: string;
  createdBy: string;
  createdAt: string;
};

export type AutoReplyRule = { channel: string; basis: string; templateId: string | null; whatsappTemplate: string | null; whatsappLanguage: string | null; enabled: boolean; updatedBy: string };
export type AutoReplyRules = {
  brandId: string;
  rules: AutoReplyRule[];
  options: {
    /** personal: the template uses personal variables (auto-replies send their fallbacks). */
    email: { id: string; name: string; category: string; allowed: string[]; personal?: boolean }[];
    sms: { id: string; name: string; category: string; allowed: string[] }[];
    whatsapp: { name: string; language: string; label: string; category: string; allowed: string[] }[];
  };
  canEdit: boolean;
};

export type CsvPreview = { headings: string[]; rows: number; sample: string[][]; suggested: Record<string, string>; fields: string[]; maxRows: number };
export type CsvResult = { created: number; updated: number; repeat: number; held: number; invalid: number; notVisible: number; consentRecorded: number; consentNotRecorded: number; rows: number; problems: { row: number; fields: string[] }[] };

/** Where a card can be dropped on the board, and the action that does it (the API checks again). */
export function dropAction(from: Column, to: Column, system: 'built_in' | 'crm'): Action | null {
  const crmOwned = system === 'crm';
  if (to === 'mql' && from === 'new') return 'mark_mql';
  if (to === 'sql' && (from === 'new' || from === 'mql')) return 'hand_off';
  if (crmOwned) return null;
  if (to === 'accepted' && from === 'sql') return 'accept';
  if (to === 'rejected' && from === 'sql') return 'reject';
  if (to === 'won' && from === 'accepted') return 'won';
  if (to === 'lost' && (from === 'new' || from === 'mql' || from === 'sql' || from === 'accepted')) return 'lost';
  return null;
}

/** The actions the board's buttons offer for a card (a lead's page uses the API's own list). */
export function cardActions(lead: Pick<LeadItem, 'column' | 'system'>): Action[] {
  const all: [Column, Action][] = [
    ['mql', 'mark_mql'],
    ['sql', 'hand_off'],
    ['accepted', 'accept'],
    ['rejected', 'reject'],
    ['won', 'won'],
    ['lost', 'lost'],
  ];
  return all.filter(([to]) => dropAction(lead.column, to, lead.system) !== null).map(([, action]) => action);
}

export const needsReason = (action: Action) => action === 'reject' || action === 'lost';

/** "2 h 05 m" / "45 m" from minutes (negative: overdue by). */
export function durationParts(minutes: number): { hours: number; minutes: number } {
  const total = Math.abs(minutes);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** Comma-separated words into a clean list (owner rule countries / cities). */
export function listFrom(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** A file as base64 for the CSV upload. */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A value as a message-key part (keys use - where the API uses _). */
export const keyPart = (value: string) => value.replace(/_/g, '-');

/** A phone number (or a name that is one) kept left to right inside Arabic text: "+971 50…" never shows its "+" at the wrong end. */
export const PHONE_LIKE = /^\+?[\d\s().-]{6,}$/;
export const ltrText = (text: string) => (PHONE_LIKE.test(text.trim()) ? `\u2066${text}\u2069` : text);
