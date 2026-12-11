// M24 Predictive 2 as the API sends it.
import type { Tone } from '@whinora/whin-ui';

export type Refusal = { code: string; have: number; need: number; counts?: Record<string, number> };
export type ClvHoldout = {
  cutoff: string;
  days: number;
  customers: number;
  predictedPurchases: number;
  actualPurchases: number;
  purchasesErrorPct: number | null;
  mae: number;
  baselineMae: number;
  predictedSpend: string;
  actualSpend: string;
  spendErrorPct: number | null;
};
export type ClvMetrics = { customers: number; repeatBuyers: number; leftOutOtherCurrency: number; frequencySpendCorrelation: number | null; holdout: ClvHoldout };
export type ValueModel<M = Record<string, unknown>> = {
  id: string;
  version: number;
  outcome: 'fitted' | 'refused';
  trigger: 'first' | 'schedule' | 'manual';
  currency: string;
  trainedAt: string;
  checkedAt: string;
  trainedBy: string | null;
  nextRefitOn: string;
  metrics: M | null;
  refusal: Refusal | null;
};
export type ClvBand = 'top' | 'middle' | 'low';
export type PredictionsOverview = {
  currency: string;
  models: { clv: ValueModel<ClvMetrics> | null };
  clv: { bands: Record<ClvBand, number>; total12m: string; top: { id: string; name: string | null; spend12m: string; pAlive: number; purchases12m: number; band: ClvBand }[] | null };
  can: { recompute: boolean; seeContacts: boolean };
};
export type ContactClv = { currency: string; pAlive: number; purchases12m: number; valuePerPurchase: string; spend12m: string; band: ClvBand; inputs: { x: number; recencyWeeks: number; ageWeeks: number; avgValue: number | null }; computedAt: string };
export type ContactPredictions = { profilingConsent: boolean; models: Record<string, 'fitted' | 'refused' | null>; clv: ContactClv | null };

export const CLV_BAND_TONE: Record<ClvBand, Tone> = { top: 'success', middle: 'info', low: 'neutral' };
export const OUTCOME_TONE: Record<'fitted' | 'refused', Tone> = { fitted: 'success', refused: 'warning' };

/** A share 0–1 as a whole percentage. */
export const percent = (value: number) => Math.round(value * 100);

/** The message key of a refusal code (too_few_customers → predict.refusal.tooFewCustomers). */
export const refusalKey = (code: string) => `predict.refusal.${code.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())}`;
