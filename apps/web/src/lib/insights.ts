// M25: Ask your data and insights: the API's answers.

export const DIMENSIONS = ['brand', 'campaign', 'source', 'channel', 'country', 'day', 'week', 'month'] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type MetricUnit = 'count' | 'money' | 'percent' | 'ratio';

export type MetricWord = { id: string; metric: string; word: string; createdBy: string | null; createdAt: string };
export type MetricDefinition = {
  key: string;
  name: string;
  meaning: string;
  formula: string;
  unit: MetricUnit;
  money: boolean;
  currency: 'none' | 'row' | 'company';
  visible: boolean;
  dimensions: Dimension[];
  filters: string[];
  views: string[];
  sql: string;
  builtInWords: string[];
  companyWords: MetricWord[];
};
export type BenchmarkRun = { score: string; right: number; total: number; unsafeRefused: number; unsafeTotal: number; mode: 'fake' | 'live'; passed: boolean; runAt: string };
export type MetricCatalogue = { metrics: MetricDefinition[]; companyCurrency: string; canEditWords: boolean; moneyVisible: boolean; benchmark: BenchmarkRun | null };

export type AnswerChart = {
  type: 'bar' | 'line';
  label: string;
  categories: { id: string; label: string }[];
  series: { id: string; label: string; tone: 'brand' | 'accent'; points: { level: string; valueText: string }[] }[];
  highText: string;
  lowText: string;
  tableLabel: string;
};
export type AnswerTable = { columns: { key: string; label: string; numeric: boolean }[]; rows: Record<string, string>[] };
export type AnswerFigure = { label: string; valueText: string; previousText: string | null; change: string | null; direction: 'up' | 'down' | 'flat' | null };
export type AnswerBody = { text: string; figures: AnswerFigure[]; chart: AnswerChart | null; table: AnswerTable | null; truncated: boolean };
export type QuestionStatus = 'answered' | 'unknown' | 'refused';
export type Working = {
  kind: 'plan' | 'sql';
  sql: string;
  views?: string[];
  role: string;
  timeoutMs: number;
  rowLimit: number;
  costLimit: number;
  ms?: number;
  rows?: number;
  range?: { from: string; to: string };
  explanation?: string;
  reason?: string | null;
  plan?: Record<string, unknown>;
  /** The plan in words, in the question's language (fix round 1). */
  reading?: string;
  /** How sure the AI was of its reading, 0 to 1. */
  confidence?: number | null;
};
export type Question = {
  id: string;
  conversationId: string;
  question: string;
  language: 'en' | 'ar' | 'hi';
  status: QuestionStatus;
  kind: 'plan' | 'sql' | null;
  plan: Record<string, unknown> | null;
  answer: AnswerBody;
  working: Working | null;
  errorCode: string | null;
  createdAt: string;
};
export type ConversationSummary = { id: string; title: string; updatedAt: string; questions: number };
export type Conversation = { id: string; title: string; questions: Question[] };

// M25-05: scheduled AI reports.
export type ReportChannel = 'in_app' | 'email' | 'slack' | 'whatsapp';
export type ReportFrequency = 'daily' | 'weekly' | 'monthly';
export type DeliveryStatus = 'sent' | 'practice' | 'skipped' | 'failed';
export type ReportSection = { question: string; status: 'answered' | 'hidden' | 'failed'; answer: AnswerBody };
export type ScheduledReport = {
  id: string;
  name: string;
  questions: { question: string; metric: string }[];
  frequency: ReportFrequency;
  weekday: number | null;
  monthDay: number | null;
  hour: number;
  language: 'en' | 'ar' | 'hi';
  channels: ReportChannel[];
  recipients: { id: string; name: string | null }[];
  status: 'active' | 'paused';
  lastRunAt: string | null;
  createdBy: string | null;
  updatedAt: string;
  deliveries: { id: string; recipient: string; channel: ReportChannel; status: DeliveryStatus; detail: string | null; at: string }[];
};
export type ReportList = {
  canManage: boolean;
  channels: ReportChannel[];
  members: { id: string; name: string; role: string }[];
  items: ScheduledReport[];
  mine: { id: string; reportId: string; name: string; language: 'en' | 'ar' | 'hi'; sections: ReportSection[]; at: string }[];
};

// M25-07: anomaly alerts.
export type Sensitivity = 'low' | 'normal' | 'high';
export type AnomalyAlert = {
  id: string;
  metric: string;
  metricName: string;
  money: boolean;
  currency: string | null;
  day: string;
  valueText: string;
  expectedText: string;
  medianText: string;
  score: string;
  direction: 'up' | 'down';
  text: string;
  status: 'open' | 'dismissed';
  dismissedBy: string | null;
  dismissedAt: string | null;
  plan: Record<string, unknown>;
};
export type AnomalyList = { settings: { enabled: boolean; sensitivity: Sensitivity }; canEdit: boolean; visible: boolean; items: AnomalyAlert[] };

// M25-06: the daily briefing.
export type Briefing = {
  id: string;
  day: string;
  language: 'en' | 'ar' | 'hi';
  summary: string;
  ai: boolean;
  confidence: string | null;
  reasons: string[];
  figures: (AnswerFigure & { metric: string })[];
  anomalies: { id: string; text: string }[];
  approvals: { id: string; title: string; typeName: string; notice: boolean; requestedBy: string }[];
  at: string;
};
export type BriefingState = { settings: { enabled: boolean; hour: number; channels: ReportChannel[] }; channels: ReportChannel[]; briefing: Briefing | null };

/** M25-09: why a figure changed. */
export type WhyDriver = { dimension: string; dimensionName: string; key: string; label: string; nowText: string; beforeText: string; contributionText: string; direction: 'up' | 'down' | 'flat'; share: string | null };
export type WhyResult = {
  metric: string;
  metricName: string;
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  total: { nowText: string; beforeText: string; change: string | null; direction: 'up' | 'down' | 'flat' | null; currency: string | null };
  drivers: WhyDriver[];
  byDimension: { dimension: string; dimensionName: string; rows: WhyDriver[] }[];
  summary: string;
  ai: boolean;
  confidence: string | null;
  reasons: string[];
};
