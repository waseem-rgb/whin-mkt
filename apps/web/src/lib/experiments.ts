// M27 Experimentation 2 as the API sends it.
export type Method = 'fixed' | 'sequential' | 'bayesian';
export const METHODS: readonly Method[] = ['fixed', 'sequential', 'bayesian'];

export type Guardrail = { code: 'enough_people' | 'enough_plan' | 'sample_ratio' | 'unsubscribes'; passed: boolean; params: Record<string, string | number> };
export type Recommendation = 'no_data' | 'send_winner' | 'keep_running' | 'wait_for_end' | 'stop_no_difference' | 'check_setup' | 'guardrail_hurt';
export type Lift = { diff: number; low: number; high: number; relative: number | null; relLow: number | null; relHigh: number | null; arm: string; against: string };
export type Assessment = {
  method: Method;
  leader: string | null;
  confidence: number | null;
  p: number | null;
  lift: Lift | null;
  bayes: { probBest: Record<string, number>; expectedLoss: Record<string, number> } | null;
  guardrails: Guardrail[];
  winner: string | null;
  recommendation: { code: Recommendation; params: Record<string, string | number> };
};

export type SampleSizeInput = { baselinePct: string; minLiftPct: string; variants: string; confidencePct: string; powerPct: string; dailyPeople: string };
export type SampleSize = { perVariant: number; total: number; days: number | null; alphaPerComparison: number; target: number };

/** A key part from a code (keys have no underscores). */
export const keyPart = (value: string) => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
