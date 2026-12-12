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

type SimPlan = { budget: Record<string, number>; total: number; expected: SimForecastBand };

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
