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
