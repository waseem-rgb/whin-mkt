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

/** M27-04: one wave, recompute or final choice of a bandit — the share per version or arm. */
export type BanditStep = { step: number; kind?: 'wave' | 'recompute' | 'final'; shares: Record<string, number>; people?: number | null; at: string };

export type SampleSizeInput = { baselinePct: string; minLiftPct: string; variants: string; confidencePct: string; powerPct: string; dailyPeople: string };
export type SampleSize = { perVariant: number; total: number; days: number | null; alphaPerComparison: number; target: number };

/** A key part from a code (keys have no underscores). */
export const keyPart = (value: string) => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

// M27-02: journey, page and offer tests; every test on the Experiments page.
export type TestKind = 'journey' | 'page' | 'offer';
export const TEST_KINDS: readonly TestKind[] = ['journey', 'page', 'offer'];
export type TestStatus = 'draft' | 'running' | 'completed' | 'stopped';
export type ExperimentArm = { label: string; ref: string; name: string; refStatus: string | null; share: number; n: number; x: number; rate: number | null };
export type ExperimentTest = {
  id: string;
  kind: TestKind;
  name: string;
  brandId: string;
  method: Method;
  /** M27-04 */
  bandit: boolean;
  banditSteps: BanditStep[] | null;
  outcomeDays: number;
  status: TestStatus;
  arms: ExperimentArm[];
  assessment: Assessment | null;
  startedAt: string | null;
  endedAt: string | null;
  winner: { label: string; by: string | null } | null;
  applied: { at: string; by: string | null } | null;
  createdBy: string | null;
  updatedAt: string;
  can: { edit: boolean; start: boolean; stop: boolean; complete: boolean; apply: boolean };
};
export type AbSummary = {
  id: string;
  campaignId: string;
  campaignName: string;
  brandId: string | null;
  name: string;
  variable: string;
  channel: string;
  metric: string;
  delivery: 'real' | 'practice';
  method: Method;
  status: string;
  cells: number;
  winner: { label: string; reason: string } | null;
  assessment: Assessment | null;
};
export type TestsPage = { items: ExperimentTest[]; abTests: AbSummary[]; can: { create: boolean } };
export type TestOptions = {
  journeys: { id: string; brandId: string; name: string }[];
  pages: { id: string; brandId: string; siteId: string; name: string }[];
  offers: { id: string; brandId: string; slotId: string; slotKey: string; name: string }[];
};
/** The group arms must share: a brand's journeys, a site's pages, a slot's offers. */
export function groupOf(options: TestOptions, kind: TestKind, ref: string): string | null {
  if (kind === 'journey') return options.journeys.find((j) => j.id === ref)?.brandId ?? null;
  if (kind === 'page') return options.pages.find((p) => p.id === ref)?.siteId ?? null;
  return options.offers.find((o) => o.id === ref)?.slotId ?? null;
}
export function choicesOf(options: TestOptions, kind: TestKind): { id: string; name: string; group: string }[] {
  if (kind === 'journey') return options.journeys.map((j) => ({ id: j.id, name: j.name, group: j.brandId }));
  if (kind === 'page') return options.pages.map((p) => ({ id: p.id, name: p.name, group: p.siteId }));
  return options.offers.map((o) => ({ id: o.id, name: `${o.slotKey} · ${o.name}`, group: o.slotId }));
}

// ------------------------------------------------------------ M27-05 holdouts

export type HoldoutGroup = { people: number; buyers: number; revenue: number; rate: number | null; revenuePerPerson: number | null };
export type HoldoutPeriod = {
  id: string;
  share: number;
  startedAt: string;
  endedAt: string | null;
  holdout: HoldoutGroup;
  rest: HoldoutGroup;
  difference: { diff: number; low: number; high: number } | null;
  lift: number | null;
  enough: boolean;
  missing: { holdoutPeople: number; restPeople: number; holdoutBuyers: number; restBuyers: number } | null;
  verdict: 'not_enough' | 'proven' | 'no_proof' | 'negative';
};
export type Holdout = { scope: 'company' | 'brand'; brandId: string | null; brandName: string | null; enabled: boolean; share: number; since: string | null; updatedBy: string | null; updatedAt: string | null; periods: HoldoutPeriod[]; olderPeriods?: number };
export type HoldoutsPage = { items: Holdout[]; currency: string; can: { edit: boolean }; limits: { min: number; max: number; default: number } };

// ------------------------------------------------------------ M27-06 test ideas

export type TestIdea = {
  kind: 'subject' | 'content' | 'send_time' | 'offer' | 'multivariate' | 'journey' | 'page';
  channel: string | null;
  metric: 'open' | 'click' | 'order';
  hypothesis: string;
  variants: string[];
  why: string;
  reason: string;
  baselinePct: number;
  minLiftPct: number;
  peoplePerVariant: number | null;
  days: number | null;
};
export type TestIdeas = { suggestionId: string; source: 'ai' | 'rules'; fallback: string | null; confidence: number | null; reasons: string[]; language: string; ideas: TestIdea[] };
