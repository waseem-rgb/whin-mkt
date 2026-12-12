// M26-02: next-best-offer as a contextual bandit, the pure part (WD-352). Each offer in a slot is an
// arm; the context is the person's lifetime-value band × discount sensitivity. Thompson sampling: for
// each arm a Beta posterior of the chance to buy in this context, whose prior is the arm's results in
// every other context (shrunk: at most 20 pseudo-observations), so a new context starts from what the offer
// does overall and moves to its own results as they come. The arm with the highest sampled kept value
// (chance to buy × (1 − cost share)) wins. The same seed always gives the same choice.
import { betaSample, type PersonContext, type Random, seeded } from './personal-rules.js';

export type ArmStats = { shown: number; bought: number };
export type ArmHistory = { overall: ArmStats; byContext: Map<string, ArmStats> };
export type Arm = { id: string; costPct: number };

/** At most this many pseudo-observations come from the arm's overall results. */
export const PRIOR_STRENGTH = 20;
/** An offer with fewer measured decisions than this is still learning. */
export const LEARNING_MIN = 30;

export const CONTEXT_BANDS = ['top', 'middle', 'low', 'none'] as const;
export const CONTEXT_DISCOUNTS = ['high', 'medium', 'low', 'none'] as const;

export function contextOf(person: Pick<PersonContext, 'clvBand' | 'discountBand'>): string {
  return `${person.clvBand ?? 'none'}|${person.discountBand ?? 'none'}`;
}

const empty = (): ArmStats => ({ shown: 0, bought: 0 });

/**
 * The Beta(α, β) posterior of an arm in a context. The prior comes from the arm's results in every
 * other context (overall minus this one), so this context's own results are counted once, not twice.
 */
export function posterior(history: ArmHistory | undefined, context: string): { alpha: number; beta: number } {
  const overall = history?.overall ?? empty();
  const here = history?.byContext.get(context) ?? empty();
  const elsewhere = { shown: Math.max(0, overall.shown - here.shown), bought: Math.max(0, overall.bought - here.bought) };
  const mean = (1 + elsewhere.bought) / (2 + elsewhere.shown);
  const strength = Math.min(elsewhere.shown, PRIOR_STRENGTH);
  return { alpha: 1 + strength * mean + here.bought, beta: 1 + strength * (1 - mean) + (here.shown - here.bought) };
}

/** One Thompson draw: the arm with the best sampled kept value. */
export function chooseArm(arms: Arm[], histories: Map<string, ArmHistory>, context: string, random: Random): { id: string; value: number } {
  let best: { id: string; value: number } | null = null;
  for (const arm of arms) {
    const { alpha, beta } = posterior(histories.get(arm.id), context);
    const value = betaSample(alpha, beta, random) * (1 - arm.costPct / 100);
    if (!best || value > best.value) best = { id: arm.id, value };
  }
  return best!;
}

/** The share of choices each arm gets now in a context (many seeded draws). */
export function shareOfChoices(arms: Arm[], histories: Map<string, ArmHistory>, context: string, draws = 400, seed = 1): Record<string, number> {
  const random = seeded(seed);
  const wins: Record<string, number> = Object.fromEntries(arms.map((arm) => [arm.id, 0]));
  for (let index = 0; index < draws; index += 1) wins[chooseArm(arms, histories, context, random).id]! += 1;
  return Object.fromEntries(Object.entries(wins).map(([id, n]) => [id, Math.round((n / draws) * 1000) / 1000]));
}

/** Histories from rows of (arm, context, shown, bought). */
export function historiesOf(rows: { choice: string; context: string; shown: number; bought: number }[]): Map<string, ArmHistory> {
  const out = new Map<string, ArmHistory>();
  for (const row of rows) {
    let history = out.get(row.choice);
    if (!history) out.set(row.choice, (history = { overall: empty(), byContext: new Map() }));
    history.overall.shown += row.shown;
    history.overall.bought += row.bought;
    const here = history.byContext.get(row.context) ?? empty();
    here.shown += row.shown;
    here.bought += row.bought;
    history.byContext.set(row.context, here);
  }
  return out;
}
