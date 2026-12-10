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
