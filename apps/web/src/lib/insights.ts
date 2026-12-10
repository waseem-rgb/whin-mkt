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
export type MetricCatalogue = { metrics: MetricDefinition[]; companyCurrency: string; canEditWords: boolean; moneyVisible: boolean };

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
