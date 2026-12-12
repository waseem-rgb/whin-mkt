// M28 Attribution 2: the API's answers (types only).

export type Band = { mean: number; low: number; high: number };

export type MmmChannel = {
  key: string;
  decay: number;
  half: number;
  spend: number;
  contribution: Band;
  roi: Band | null;
  share: number;
  weeklyMean: number;
  weeklyMax: number;
  curve: ({ spend: number } & Band)[];
};

export type MmmResult = {
  weeks: number;
  from: string;
  to: string;
  revenue: number;
  baseline: Band;
  channels: MmmChannel[];
  fit: { r2: number; holdoutMape: number | null };
  actual: number[];
  fitted: number[];
};

export type MmmRun = {
  id: string;
  source: 'company' | 'practice';
  trigger: 'manual' | 'weekly';
  status: 'queued' | 'running' | 'done' | 'failed' | 'not_enough_data';
  currency: string;
  requestedBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  missing: { what: 'weeks' | 'varying_channel'; have: number; need: number }[];
  error: string | null;
  result?: MmmResult | null;
};

export type MmmOverview = { currency: string; canRun: boolean; runs: MmmRun[]; latest: { company: MmmRun | null; practice: MmmRun | null } };

export type SimForecastBand = { total: Band; perChannel: ({ key: string } & Band)[] };

export type BudgetScenario = {
  id: string;
  name: string;
  runId: string;
  source: 'company' | 'practice';
  currency: string;
  budget: Record<string, number>;
  weeklyTotal: number;
  expected: SimForecastBand;
  createdBy: string | null;
  createdAt: string;
  /** Saved from the latest model. */
  current: boolean;
};

/** vsCurrent: change in weekly media revenue vs the current split; roi: media revenue per 1 spent (90% intervals, paired draws). */
type SimPlan = { budget: Record<string, number>; total: number; expected: SimForecastBand; vsCurrent: Band; roi: Band | null };

export type SimOverview =
  | { source: 'company' | 'practice'; status: 'no_model'; canSave: boolean; scenarios: BudgetScenario[] }
  | {
      source: 'company' | 'practice';
      status: 'ready';
      canSave: boolean;
      run: { id: string; finishedAt: string; from: string; to: string; weeks: number };
      currency: string;
      stretch: number;
      channels: { key: string; weeklyMean: number; weeklyMax: number; limit: number }[];
      baseline: Band;
      current: SimPlan;
      best: SimPlan;
      scenarios: BudgetScenario[];
    };

export type SimForecast = SimPlan & { runId: string; currency: string; beyond: string[]; best: SimPlan };

export type LiftTest = {
  id: string;
  brandId: string;
  name: string;
  kind: 'audience' | 'geo';
  metric: 'purchases' | 'leads';
  status: 'draft' | 'running' | 'ended';
  holdoutPct: number;
  sourceId: string | null;
  sourceName: string | null;
  treatmentListId: string | null;
  holdoutListId: string | null;
  testCities: string[];
  controlCities: string[];
  preDays: number;
  startedAt: string | null;
  endedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  canEdit: boolean;
};

export type LiftList = {
  items: LiftTest[];
  canEdit: boolean;
  options: { brands: { id: string; name: string }[]; audiences: { id: string; name: string; kind: string; brandId: string | null; members: number }[]; cities: { city: string; people: number }[] };
};

type Estimate = { estimate: number; low: number; high: number };
type LiftMissing = { what: 'treatment' | 'holdout' | 'converters' | 'pre_days' | 'test_days' | 'pre_outcomes' | 'control_outcomes'; have: number; need: number };
type LiftVerdict = 'proven' | 'not_proven' | 'not_enough_data';
type LiftGroup = { people: number; converters: number; rate: number | null; revenue: number | null; revenuePerPerson: number | null };

export type LiftResults =
  | { test: LiftTest; status: 'not_started'; from?: undefined; to?: undefined; currency?: undefined; moneyVisible?: undefined; audience?: undefined; geo?: undefined }
  | {
      test: LiftTest;
      status: 'measured';
      from: string;
      to: string;
      currency: string;
      moneyVisible: boolean;
      audience?: { verdict: LiftVerdict; missing: LiftMissing[]; difference: Estimate | null; relative: Estimate | null; extraConverters: Estimate | null; treatment: LiftGroup; holdout: LiftGroup };
      geo?: { verdict: LiftVerdict; missing: LiftMissing[]; counterfactual: number | null; lift: Estimate | null; relative: Estimate | null; actual: number; controlDuring: number; testPre: number; controlPre: number; preDays: number; testDays: number };
    };

export type Opportunity = {
  id: string;
  name: string;
  outcome: 'open' | 'won' | 'lost';
  stage: string | null;
  /** Null without budget:view. */
  amount: string | null;
  currency: string;
  origin: 'hand' | 'crm';
  brandId: string | null;
  brandName: string | null;
  leadId: string | null;
  leadTitle: string | null;
  contactId: string | null;
  contactName: string | null;
  accountId: string | null;
  accountName: string | null;
  openedAt: string;
  closedAt: string | null;
  createdBy: string | null;
  updatedAt: string;
};

export type OpportunityList = {
  items: Opportunity[];
  currency: string;
  crmConnected: boolean;
  canEdit: boolean;
  canSync: boolean;
  moneyVisible: boolean;
  options: { leads: { id: string; title: string; contactName: string | null; stage: string }[]; accounts: { id: string; name: string }[] };
};

export type PipelineSum = { count: number; open: number; won: number; lost: number; openAmount: string | null; wonAmount: string | null; winRate: string | null };

export type PipelineReport = {
  from: string;
  to: string;
  currency: string;
  moneyVisible: boolean;
  influenceDays: number;
  totals: PipelineSum;
  accounts: (PipelineSum & { accountId: string | null; accountName: string | null })[];
  campaigns: { campaignId: string; campaignName: string | null; sourced: PipelineSum; influenced: PipelineSum }[];
};

// M28-05 costs per result.

export type CostReason = 'no_spend' | 'no_leads' | 'no_customers' | 'no_revenue';
export type SpendSource = 'ad_sync' | 'entered';
/** spendSources and reasons are missing in CFO copies saved before the M28 review fix. */
export type CostRow = { key: string; spend: string; spendSources?: SpendSource[]; leads: number; customers: number; revenue: string; cpl: string | null; cac: string | null; roas: string | null; paybackMonths: string | null; reasons?: { cpl: CostReason | null; cac: CostReason | null; roas: CostReason | null; payback: CostReason | null } };
export type AdCampaignCostRow = CostRow & { name: string; platform: string };

export type CostsReport = {
  from: string;
  to: string;
  currency: string;
  brandId: string | null;
  brands: { id: string; name: string }[];
  grossMarginPct: number | null;
  paybackBasis: 'margin' | 'revenue';
  paybackValueMonths: number;
  canEditMargin: boolean;
  rows: CostRow[];
  platforms: CostRow[];
  adCampaigns: AdCampaignCostRow[];
  total: CostRow;
};

// M28-06 offline conversions.
export type OfflineProblem = { row: number; code: 'order_id' | 'identifier' | 'amount' | 'currency' | 'date' };
export type OfflineUpload = { id: string; name: string; via: 'csv' | 'api'; rows: number; matched: number; noConsent: number; unmatched: number; duplicates: number; invalid: number; queuedForAds: number; problems: OfflineProblem[]; createdBy: string | null; createdAt: string };
export type OfflineList = { items: OfflineUpload[]; currency: string; unmatchedWaiting: number; maxRows: number; canUpload: boolean };

// M28-07 CFO report.
export type CfoReport = {
  from: string;
  to: string;
  currency: string;
  revenueSource: 'finance' | 'mkt';
  revenueNote: 'mkt_revenue' | 'finance_unavailable' | 'finance_partial' | null;
  /** Missing in copies saved before the M28 review fix. */
  mktRevenue?: { wonDeals: string; purchases: string } | null;
  headline: { spend: string; revenue: string; totalRevenue: string | null; marketingShare: string | null; roas: string | null; leads: number; customers: number; cac: string | null; paybackMonths: string | null; grossMarginPct: number | null };
  channels: CostRow[];
  mmm: { finishedAt: string; source: string; weeks: number; channels: { key: string; roi: { mean: number; low: number; high: number } | null; share: number }[] } | null;
  lift: { id: string; name: string; kind: 'audience' | 'geo'; endedAt: string; verdict: string; relative: { estimate: number; low: number; high: number } | null }[];
  generatedAt: string;
};
export type CfoSaved = { id: string; title: string; from: string; to: string; revenueSource: 'finance' | 'mkt'; createdBy: string | null; createdAt: string };
export type CfoPreview = { report: CfoReport; saved: CfoSaved[]; canSave: boolean };
