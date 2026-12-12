// M10-02, M10-03, M10-04: Analytics & ROI types (the API's answers).

export const MODELS = ['first', 'last', 'linear', 'time_decay', 'position', 'recorded'] as const;
export type Model = (typeof MODELS)[number];
export type Brand = { id: string; name: string };

export type AnalyticsSettings = { lookbackDays: number; includeSends: boolean; defaultModel: Model; halfLifeDays: number; updatedBy: string | null; updatedAt: string | null; canEdit: boolean };

/** MF-1: `revenue` is left out by the API without budget:view. */
export type CreditRow = { key: string; leads: string; mqls: string; sqls: string; won: Record<string, string>; revenue?: Record<string, string> };
export type AttributionPath = {
  id: string;
  name: string | null;
  wonAt: string;
  revenue: { amount: string; currency: string } | null;
  touches: { at: string; kind: string; channel: string; campaignId: string | null; campaign: string | null }[];
  shares: Record<string, string[]>;
};
export type AttributionReport = {
  from: string;
  to: string;
  brandId: string | null;
  brands: Brand[];
  timeZone: string;
  companyCurrency: string;
  by: 'campaign' | 'channel';
  model: Model;
  lookbackDays: number;
  halfLifeDays: number;
  includeSends: boolean;
  revenueSource: 'mkt' | 'finance';
  financeConnected: boolean;
  financeNote: string | null;
  currencies: string[];
  touchpoints: number;
  conversions: { leads: number; mqls: number; sqls: number; won: number };
  labels: Record<string, string | null>;
  models: { model: Model | 'data_driven'; rows: CreditRow[]; total: Omit<CreditRow, 'key'> }[];
  paths: AttributionPath[];
  masked: boolean;
  moneyVisible: boolean;
  /** M28-01: how the data-driven model learned, or what it still needs. */
  dataDriven?: DataDrivenInfo;
};

/** M28-01: the data-driven (Markov removal-effect) model's learning. */
export type DataDrivenInfo = {
  method: 'markov';
  status: 'ready' | 'not_enough_data';
  stage: 'won' | 'sql' | 'mql';
  converting: number;
  nonConverting: number;
  confidence: 'early' | 'normal' | null;
  missing: { what: 'converting' | 'non_converting' | 'keys'; have: number; need: number }[];
  effects: { key: string; label: string | null; effect: string; share: string }[];
};

/** MF-1: the money fields (budget … roas) and the chart are left out by the API without budget:view. */
export type CampaignRoiRow = {
  key: string;
  label: string | null;
  budget?: string | null;
  spend?: string;
  budgetUsed?: string | null;
  leads: string;
  mqls: string;
  sqls: string;
  won: string;
  revenue?: string;
  roi?: string | null;
  roas?: string | null;
};
export type CampaignRoiTable = { currency: string; rows: CampaignRoiRow[]; total: CampaignRoiRow; chart: { max: string; items: { key: string; label: string | null; spend: string; revenue: string; spendLevel: string; revenueLevel: string }[] } | null };
export type CampaignRoiReport = {
  from: string;
  to: string;
  brandId: string | null;
  brands: Brand[];
  timeZone: string;
  companyCurrency: string;
  model: Model;
  lookbackDays: number;
  halfLifeDays: number;
  sources: { spend: 'mkt'; revenue: 'mkt' | 'finance'; stages: 'mkt' | 'crm' };
  financeConnected: boolean;
  financeNote: string | null;
  crmConnected: boolean;
  wonWithoutAmount: number;
  countsAllCurrencies: boolean;
  moneyVisible: boolean;
  tables: CampaignRoiTable[];
};

/** `skipped`: leads that reached this stage without the one before it (WD-128; not in the rate). */
export type FunnelStage = { key: 'visitors' | 'leads' | 'mqls' | 'sqls' | 'opportunities' | 'won' | 'paid'; count: number | null; source: 'mkt' | 'crm' | 'finance'; rate: string | null; dropOff: number | null; medianDays: string | null; level: string; skipped?: number };
export type FunnelReport = {
  from: string;
  to: string;
  brandId: string | null;
  brands: Brand[];
  timeZone: string;
  filters: { campaignId: string | null; source: string | null; channel: string | null; country: string | null; cohort: 'week' | 'month' };
  visitorsFiltered: boolean;
  crmConnected: boolean;
  financeConnected: boolean;
  financeNote: string | null;
  stages: FunnelStage[];
  overall: string | null;
  cohorts: { period: string; leads: number; mqls: number; sqls: number; won: number; paid: number; wonRate: string | null }[];
  paidStage: boolean;
  options: { sources: string[]; channels: string[]; campaigns: { id: string; name: string }[]; countries: string[] };
};

/** A query string from the filters that have a value. */
export const queryOf = (filters: Record<string, string | number | undefined | null>) =>
  new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== null && entry[1] !== '').map(([key, value]) => [key, String(value)])).toString();

/** Downloads a CSV from the API (fetched, so a failure can be said). Returns false on failure. */
export async function downloadCsv(path: string, fallbackName: string): Promise<boolean> {
  try {
    const response = await fetch(`/api${path}`, { cache: 'no-store' });
    if (!response.ok) return false;
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ M10-01 Home figures and dashboards

export type Figure = { value: string | null; previous: string | null; change: string | null; direction: 'up' | 'down' | 'flat' | null; unit: 'count' | 'money' | 'percent' };
/** CW-9 (WD-129): cost per lead is given only in the company currency (null in the others). */
export type MoneyBlock = { currency: string; spend: Figure; costPerLead: Figure | null; revenue: Figure; roi: Figure; budget: string | null; budgetUsed: Figure };
export type HomeFigures = {
  from: string;
  to: string;
  days: number;
  previous: { from: string; to: string };
  brandId: string | null;
  brands: Brand[];
  timeZone: string;
  companyCurrency: string;
  moneyVisible: boolean;
  revenueSource: 'mkt' | 'finance';
  financeNote: string | null;
  empty: boolean;
  counts: Record<'leads' | 'mqls' | 'sqls' | 'mqlToSql' | 'won' | 'emailSent' | 'emailOpenRate' | 'emailClickRate' | 'whatsappSent' | 'whatsappReadRate' | 'activeJourneys', Figure>;
  money: MoneyBlock[];
  campaigns?: { currency: string | null; rows: { key: string; label: string | null; leads: number; sqls: number; won: number; level: string; spend?: string; revenue?: string; roi?: string | null }[] };
  funnel?: { stages: { key: string; count: number | null; rate: string | null; level: string }[]; overall: string | null };
  attribution?: { model: Model; total: string; rows: { key: string; leads: string; level: string }[] };
  cached: boolean;
  tookMs: number;
};

export const WIDGET_TYPES = ['figures', 'money', 'reach', 'spend_revenue', 'top_campaigns', 'funnel', 'attribution'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];
export type BuiltInWidget = { id: string; type: WidgetType; size: 'small' | 'wide' };
/** M25-04: a question pinned from Ask your data; its plan is answered again each time, with the reader's rights. */
export type InsightWidget = { id: string; type: 'insight'; size: 'small' | 'wide'; title: string; plan: Record<string, unknown> };
export type Widget = BuiltInWidget | InsightWidget;
export type Dashboard = { id: string; name: string; widgets: Widget[]; shared: boolean; sample: boolean; owner: { id: string; name: string }; mine: boolean; canEdit: boolean; createdAt: string; updatedAt: string; updatedBy: string | null };
export type DashboardList = { items: Dashboard[]; widgetTypes: WidgetType[]; maxWidgets: number; canCreate: boolean; canShare: boolean };

/** The data parts a set of widgets needs from /v1/analytics/home. */
export function partsOf(widgets: Widget[]): string {
  const parts = new Set<string>();
  for (const widget of widgets) {
    if (widget.type === 'top_campaigns' || widget.type === 'spend_revenue') parts.add('campaigns');
    if (widget.type === 'funnel') parts.add('funnel');
    if (widget.type === 'attribution') parts.add('attribution');
  }
  return [...parts].sort().join(',');
}

// ------------------------------------------------------------ M10-05 Analyst weekly report

export const ACTION_LINKS: Record<string, string> = {
  campaigns: '/campaigns',
  analytics: '/analytics',
  funnel: '/analytics/funnel',
  attribution: '/analytics/attribution',
  leads: '/leads',
  leadsRoi: '/leads/roi',
  journeys: '/journeys',
  budget: '/budget',
};
export type ReportTexts = { summary: string; changes: string[]; best: string[]; worst: string[]; anomalies: string[]; actions: { title: string; why: string; link: string }[]; reasons: string[] };
export type ReportItem = { id: string; from: string; to: string; trigger: 'schedule' | 'manual'; status: 'running' | 'ready' | 'failed' | 'skipped' | 'held'; outcomeCode: string | null; language: 'en' | 'ar' | 'hi'; languages: string[]; confidence: string | null; emailed: number; sample: boolean; createdAt: string; onBehalfOf: string | null };
export type ReportSettings = { enabled: boolean; weekday: number; hour: number; language: 'en' | 'ar' | 'hi'; updatedBy: string | null; updatedAt: string | null };
export type ReportsOverview = { settings: ReportSettings; timeZone: string; subscribed: boolean; canEditSettings: boolean; canRunNow: boolean; items: ReportItem[] };
export type WeeklyReport = ReportItem & { shownLanguage: 'en' | 'ar' | 'hi'; texts: ReportTexts | null; inboxRequestId: string | null };
