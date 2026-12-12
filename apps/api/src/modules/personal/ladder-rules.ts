// M26-05: the smallest discount that still converts, the pure part (WD-355). Uplift by discount-
// sensitivity band (a T-learner per band): for each level of the ladder, the people who got it and how
// many bought within 7 days; the uplift of each level against 0% with a 95% interval; and the chosen
// level: the smallest whose buying rate is within the tolerance of the best level's. A band where a
// level has fewer than MIN_PER_LEVEL measured people is still learning: it explores every level evenly
// and says what is missing. Each person counts once per level. The holdout always gets 0% and is
// reported apart (it is not pooled into the 0% level, which is the personalised arm's own 0%).
import { type Random } from './personal-rules.js';

export const MIN_PER_LEVEL = 30;
export const BANDS = ['high', 'medium', 'low', 'none'] as const;
export type Band = (typeof BANDS)[number];
export type Cell = { people: number; bought: number };

const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

/** The difference of two rates with a 95% interval (Wald, unpooled). */
export function difference(a: Cell, b: Cell): { diff: number; low: number; high: number } | null {
  if (!a.people || !b.people) return null;
  const pa = a.bought / a.people;
  const pb = b.bought / b.people;
  const se = Math.sqrt((pa * (1 - pa)) / a.people + (pb * (1 - pb)) / b.people);
  const diff = pa - pb;
  return { diff: round(diff), low: round(diff - 1.96 * se), high: round(diff + 1.96 * se) };
}

export type BandResult = {
  band: Band;
  levels: { level: number; people: number; bought: number; rate: number | null; uplift: { diff: number; low: number; high: number } | null }[];
  status: 'chosen' | 'learning';
  chosen: number | null;
  missing: { level: number; have: number; need: number }[];
  /** The always-on holdout (0%), apart from the levels. */
  holdout: { people: number; bought: number; rate: number | null };
  /** Margin kept per 100 buyers compared with always giving the highest level (percentage points of order value). */
  savedPoints: number | null;
};

/** One band's figures and its chosen level. levels are ascending and start with 0. */
export function analyseBand(band: Band, levels: number[], cells: Map<number, Cell>, tolerance: number, held: Cell = { people: 0, bought: 0 }): BandResult {
  const holdout = { people: held.people, bought: held.bought, rate: held.people ? round(held.bought / held.people) : null };
  const zero = cells.get(0) ?? { people: 0, bought: 0 };
  const rows = levels.map((level) => {
    const cell = cells.get(level) ?? { people: 0, bought: 0 };
    return { level, people: cell.people, bought: cell.bought, rate: cell.people ? round(cell.bought / cell.people) : null, uplift: level === 0 ? null : difference(cell, zero) };
  });
  const missing = rows.filter((row) => row.people < MIN_PER_LEVEL).map((row) => ({ level: row.level, have: row.people, need: MIN_PER_LEVEL }));
  if (missing.length) return { band, levels: rows, holdout, status: 'learning', chosen: null, missing, savedPoints: null };
  const best = Math.max(...rows.map((row) => row.rate ?? 0));
  const chosen = rows.find((row) => (row.rate ?? 0) >= tolerance * best)!.level;
  return { band, levels: rows, holdout, status: 'chosen', chosen, missing: [], savedPoints: round(levels.at(-1)! - chosen, 2) };
}

/** The level for a person: holdout 0%, exploring or learning an even random level, else the band's choice. */
export function levelFor(levels: number[], result: BandResult | undefined, exploring: boolean, random: Random): { level: number; how: 'chosen' | 'explore' } {
  if (exploring || !result || result.status === 'learning') return { level: levels[Math.floor(random() * levels.length)]!, how: 'explore' };
  return { level: result.chosen!, how: 'chosen' };
}
