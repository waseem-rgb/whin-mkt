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
export type NextMetrics = { people: number; typicalGapDays: number; holdout: { cutoff: string; days: number; judged: number; hitRate: number; baselineHitRate: number; meanErrorDays: number | null } };
export type AffinityMetrics = { customers: number; products: number; holdout: { judged: number; hitRate: number; baselineHitRate: number } };
export type DiscountMetrics = { purchases: number; discounted: number; companyShare: number; holdout: { cutoff: string; days: number; judged: number; auc: number | null } };
export type DiscountBand = 'high' | 'medium' | 'low';
/** M24-05 best channel. */
export const CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type Channel = (typeof CHANNELS)[number];
export type ChannelMetrics = { people: number; channels: Partial<Record<Channel, { sent: number; responses: number; rate: number }>>; holdout: { cutoff: string; days: number; judged: number; rate: number; baselineRate: number; baseline: Channel } };
export type NextStatus = 'upcoming' | 'overdue';
export type PredictionsOverview = {
  currency: string;
  models: { clv: ValueModel<ClvMetrics> | null; next_purchase: ValueModel<NextMetrics> | null; affinity: ValueModel<AffinityMetrics> | null; discount: ValueModel<DiscountMetrics> | null; best_channel?: ValueModel<ChannelMetrics> | null };
  clv: { bands: Record<ClvBand, number>; total12m: string; top: { id: string; name: string | null; spend12m: string; pAlive: number; purchases12m: number; band: ClvBand }[] | null };
  nextPurchase: { due30: number; overdue: number; soon: { id: string; name: string | null; on: string; from: string; to: string; status: NextStatus }[] | null };
  affinity: { pairs: { a: string; b: string; customers: number; lift: number }[] };
  discount: { bands: Record<DiscountBand, number> };
  bestChannel?: { people: Partial<Record<Channel, { people: number; own: number }>> };
  can: { recompute: boolean; seeContacts: boolean; lookalikes?: boolean; campaignForecast?: boolean };
};
export type ContactClv = { currency: string; pAlive: number; purchases12m: number; valuePerPurchase: string; spend12m: string; band: ClvBand; inputs: { x: number; recencyWeeks: number; ageWeeks: number; avgValue: number | null }; computedAt: string };
export type ContactPredictions = {
  profilingConsent: boolean;
  models: Record<string, 'fitted' | 'refused' | null>;
  clv: ContactClv | null;
  nextPurchase?: { on: string; from: string; to: string; status: NextStatus; gapDays: number } | null;
  affinity?: { favourite: string | null; suggestions: { product: string; score: number; lift: number; because: string[] }[] } | null;
  discount?: { share: number; band: DiscountBand; purchases: number; discounted: number } | null;
  bestChannel?: { channel: Channel; basis: 'person' | 'company'; rates: Partial<Record<Channel, { sent: number; responses: number; rate: number }>> } | null;
};

export const CLV_BAND_TONE: Record<ClvBand, Tone> = { top: 'success', middle: 'info', low: 'neutral' };
export const NEXT_TONE: Record<NextStatus, Tone> = { upcoming: 'info', overdue: 'warning' };
export const DISCOUNT_TONE: Record<DiscountBand, Tone> = { high: 'warning', medium: 'info', low: 'neutral' };
export const OUTCOME_TONE: Record<'fitted' | 'refused', Tone> = { fitted: 'success', refused: 'warning' };

/** A share 0–1 as a whole percentage. */
export const percent = (value: number) => Math.round(value * 100);

/** The message key of a refusal code (too_few_customers → predict.refusal.tooFewCustomers). */
/** snake_case code to the camelCase of a message key. */
export const camelCode = (code: string) => code.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
export const refusalKey = (code: string) => `predict.refusal.${camelCode(code)}`;

/** M24-07 Accuracy tab: one model's holdout figure next to its baseline, or why it refused. */
export type AccuracyRow = {
  model: 'conversion' | 'churn' | 'clv' | 'next_purchase' | 'affinity' | 'discount' | 'best_channel' | 'forecast' | 'lookalike';
  name: string | null;
  outcome: 'fitted' | 'refused' | 'none';
  measure: 'auc' | 'mae' | 'hit_rate' | 'error_pct' | 'lift';
  value: number | null;
  baseline: number | null;
  baselineKind: 'chance' | 'past_rate' | 'typical_gap' | 'best_sellers' | 'company_best' | 'naive' | null;
  checkedOn: 'holdout' | 'training' | null;
  data: { label: 'outcomes' | 'customers' | 'judged' | 'months' | 'held_out'; n: number } | null;
  fittedAt: string | null;
  refusal: Refusal | null;
};

/** M24-03 lookalike audiences. */
export type LookalikeSignal = { feature: string; direction: 'up' | 'down' };
export type LookalikeMetrics = { seed: number; candidates: number; size: number; heldOut: number; foundInAudience: number; recall: number; chance: number; lift: number | null; signals: LookalikeSignal[] };
export type LookalikeSeed = { kind: 'top_clv'; share: number } | { kind: 'list' | 'segment'; id: string; name: string | null };
export type Lookalike = { id: string; listId: string; name: string; seed: LookalikeSeed; size: number; members: number; metrics: LookalikeMetrics; refreshedAt: string; createdAt: string };
export type LookalikeDetail = Lookalike & { top: { id: string; name: string | null; rank: number; similarity: number; reasons: LookalikeSignal[] }[] | null };

/** M24-04 revenue and campaign forecasts. */
type ForecastBase = { currency: string; computedAt: string; months: { month: string; revenue: string }[]; thisMonthSoFar: string };
export type RevenueForecast =
  | (ForecastBase & { outcome: 'refused'; refusal: Refusal; method: null; params: null; forecast: []; quarters: null; holdout: null })
  | (ForecastBase & {
      outcome: 'fitted';
      refusal: null;
      method: 'holt' | 'holt_winters';
      params: { alpha: number; beta: number; gamma: number | null; months: number; spread: string };
      forecast: { month: string; value: string; low: string; high: string }[];
      quarters: { this: { quarter: string; actual: string; rest: string; total: string; low: string; high: string }; next: { quarter: string; total: string; low: string; high: string } };
      holdout: { months: number; mape: number | null; naiveMape: number | null; rows: { month: string; actual: string; forecast: string; naive: string }[] } | null;
    });
type CampaignBase = { currency: string; channel: string; audience: number; segmentName: string | null; windowDays: number };
export type CampaignForecast =
  | (CampaignBase & { outcome: 'refused'; refusal: Refusal; revenue: null; low: null; high: null; basis: null })
  | (CampaignBase & { outcome: 'fitted'; refusal: null; revenue: string; low: string; high: string; basis: { sends: number; recipients: number; perRecipient: number; checked: number; mape: number | null } });

/** M24-06 explanations: shares add up to result − reference. */
export type Share = { input: string; value: number | null; reference: number | null; amount: number };
export type Explanation = { result: number; reference: number; shares: Share[] };
export type Explanations = {
  profilingConsent: boolean;
  conversion: (Explanation & { method: string }) | null;
  churn: (Explanation & { method: string }) | null;
  clv: { currency: string; result: string; reference: string; shares: (Omit<Share, 'amount'> & { amount: string })[] } | null;
  nextPurchase: Explanation | null;
};
