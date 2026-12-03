// M10-02, M10-03, M10-04: Analytics & ROI types (the API's answers).

export const MODELS = ['first', 'last', 'linear', 'time_decay', 'position', 'recorded'] as const;
export type Model = (typeof MODELS)[number];
export type Brand = { id: string; name: string };

export type AnalyticsSettings = { lookbackDays: number; includeSends: boolean; defaultModel: Model; halfLifeDays: number; updatedBy: string | null; updatedAt: string | null; canEdit: boolean };

export type CreditRow = { key: string; leads: string; mqls: string; sqls: string; won: Record<string, string>; revenue: Record<string, string> };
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
  models: { model: Model; rows: CreditRow[]; total: Omit<CreditRow, 'key'> }[];
  paths: AttributionPath[];
  masked: boolean;
};

export type CampaignRoiRow = {
  key: string;
  label: string | null;
  budget: string | null;
  spend: string;
  budgetUsed: string | null;
  leads: string;
  mqls: string;
  sqls: string;
  won: string;
  revenue: string;
  roi: string | null;
  roas: string | null;
};
export type CampaignRoiTable = { currency: string; rows: CampaignRoiRow[]; total: CampaignRoiRow; chart: { max: string; items: { key: string; label: string | null; spend: string; revenue: string; spendLevel: string; revenueLevel: string }[] } };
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
  tables: CampaignRoiTable[];
};

export type FunnelStage = { key: 'visitors' | 'leads' | 'mqls' | 'sqls' | 'won' | 'paid'; count: number | null; source: 'mkt' | 'crm' | 'finance'; rate: string | null; dropOff: number | null; medianDays: string | null; level: string };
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
