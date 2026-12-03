// M08-07 / M08-10 / M08-08: the shapes of Settings › Lead sites (connections, their health, the
// paste box and CSV), Leads › Cost per lead & ROI, and the WhatsApp qualifying flow, as the API
// sends them.
import type { Health } from './ad-leads';

export const SITE_METHODS = ['email', 'webhook', 'csv'] as const;
export type SiteMethod = (typeof SITE_METHODS)[number];
export const SITE_BASES = ['service_reply_only', 'none'] as const;

export type SiteEmail = { from: string; subject: string; text: string };
export type SiteInfo = { code: string; label: string; country: 'IN' | 'AE' | 'any'; kind: string; source: string; methods: SiteMethod[]; status: 'to_confirm'; sample: SiteEmail };

export type SiteConnection = {
  id: string;
  brand: { id: string; name: string };
  site: string;
  siteLabel: string;
  source: string;
  name: string;
  method: SiteMethod;
  status: 'active' | 'paused';
  secretLast4: string;
  inboundAddress: string;
  csvMapping: Record<string, string>;
  defaultBasis: string;
  campaign: { id: string; name: string } | null;
  received: number;
  lastLeadAt: string | null;
  lastError: { code: string; at: string | null } | null;
  /** CW-3: posts refused for a bad signature (they do not change the health). */
  signatureFailures?: { count: number; lastAt: string | null };
  health: Health;
  url: string;
  createdBy: string;
  createdAt: string;
};

export type SiteLogEntry = { id: string; kind: 'lead' | 'error'; via: 'webhook' | 'email' | 'paste' | 'csv' | 'test'; enquiryId: string | null; leadId: string | null; outcome: string; listing: string | null; consent: boolean; at: string };

export type SiteConnectionDetail = SiteConnection & { errors24h: number; log: SiteLogEntry[]; sample: SiteEmail; fields: string[]; canEdit: boolean; canImport: boolean; canTest: boolean };

export type SiteCounts = { received: number; created: number; updated: number; repeat: number; held: number; errors: number };
export type ParseResult = { parsed: boolean; preview: { enquiryId: string; fields: Record<string, string>; consent: { wording: string; purposes: string[] } | null; basis: string } | null; outcome: string | null };

// ------------------------------------------------------------------ M08-10

export type RoiRow = {
  key: string;
  label: string | null;
  leads: number;
  mqls: number;
  sqls: number;
  won: number;
  sqlRate: string | null;
  /** MF-1: the amounts are left out by the API without budget:view. */
  cost?: string;
  revenue?: string;
  costPerLead?: string | null;
  costPerMql?: string | null;
  costPerSql?: string | null;
  costPerWon?: string | null;
  roi?: string | null;
};
export type RoiTable = { currency: string; rows: RoiRow[]; total: RoiRow; chart: { max: string; items: { key: string; label: string | null; cost: string; revenue: string; costLevel: string; revenueLevel: string }[] } | null };
export type RoiReport = {
  from: string;
  to: string;
  by: 'source' | 'campaign';
  brandId: string | null;
  brands: { id: string; name: string }[];
  timeZone: string;
  companyCurrency: string;
  revenueSource: 'mkt' | 'finance';
  financeConnected: boolean;
  financeNote: string | null;
  wonWithoutAmount: number;
  /** CW-4: more than one currency table: leads, MQL and SQL are every lead; won deals are per currency. */
  countsAllCurrencies?: boolean;
  tables: RoiTable[];
  wonDeals: { id: string; at: string; source: string; campaign: string | null; name: string; amount?: string | null; currency?: string | null }[];
  sources: string[];
  canEditCosts: boolean;
  /** MF-1: false without budget:view (no amounts in the answer). */
  moneyVisible?: boolean;
};
export type SourceCost = { id: string; brand: { id: string; name: string }; source: string; month: string; amount: string; currency: string; note: string; createdBy: string; updatedBy: string; updatedAt: string };

// ------------------------------------------------------------------ M08-08 qualifying flow

export const QUALIFYING_FIELDS = ['name', 'city', 'need', 'budget', 'timeline', 'company'] as const;
export const QUALIFYING_SOURCES = ['click_to_whatsapp', 'missed_call'] as const;
export type Question = { id?: string; kind: 'text' | 'buttons'; text: string; options: string[]; field: string };
export type QualifyingFlow = { brandId: string; enabled: boolean; questions: Question[]; sources: string[]; updatedBy: string | null; updatedAt: string | null; maxQuestions: number; canEdit: boolean };
export type QualifyingRun = { state: string; step: number; total: number; questions: { id: string; field: string; text: string; answer: string | null }[]; reasons: { code: string; message?: string }[]; askedAt: string | null; updatedAt: string };
