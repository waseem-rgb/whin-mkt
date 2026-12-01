// M03-06: pacing maths (pure, exact decimals with BigInt units, never floats). The forecast of a
// budget line's end spend is the linear run-rate of its ACTUAL spend since the line started,
// projected to the line's end, plus what is COMMITTED (purchase orders not billed yet).
//  - Not started yet (today before the start): forecast = actual + committed (no run-rate).
//  - Ended (today on or after the end): forecast = actual + committed.
//  - No spend: forecast = committed (0 when none).
// Alerts: "used_80" when actual + committed ≥ 80 % of the budget; "over_forecast" when the
// forecast is above the budget.
import { toUnits } from '../identity/decimal-amount.js';
import { fromUnits, type Period, quartersOf } from '../planning/plan-rules.js';

export type PacingLevel = 'used_80' | 'over_forecast';
export const PACING_LEVELS: readonly PacingLevel[] = ['used_80', 'over_forecast'];
export const USED_ALERT_PERCENT = 80n;

export type LineFigures = { budget: string; actual: string; committed: string; startsOn: string; endsOn: string };
export type Forecast = { used: string; forecast: string; usedPercent: number; elapsedDays: number; totalDays: number; levels: PacingLevel[] };

const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Integer division rounded half up (both positive). */
const divideRound = (numerator: bigint, denominator: bigint) => (numerator * 2n + denominator) / (denominator * 2n);

export function forecastLine(line: LineFigures, today: string): Forecast {
  const budget = toUnits(line.budget);
  const actual = toUnits(line.actual);
  const committed = toUnits(line.committed);
  const used = actual + committed;
  const totalDays = Math.max(1, days(line.startsOn, line.endsOn));
  let elapsedDays = 0;
  let projected = actual;
  if (today >= line.startsOn && today < line.endsOn) {
    elapsedDays = days(line.startsOn, today);
    // Rounded to whole cents (paise, fils): a forecast is a money figure.
    projected = divideRound(actual * BigInt(totalDays), BigInt(elapsedDays) * 100n) * 100n;
  } else if (today >= line.endsOn) elapsedDays = totalDays;
  const forecast = projected + committed;
  const levels: PacingLevel[] = [];
  if (budget > 0n ? used * 100n >= budget * USED_ALERT_PERCENT : used > 0n) levels.push('used_80');
  if (forecast > budget) levels.push('over_forecast');
  return {
    used: fromUnits(used),
    forecast: fromUnits(forecast),
    usedPercent: budget > 0n ? Number((used * 100n) / budget) : used > 0n ? 100 : 0,
    elapsedDays,
    totalDays,
    levels,
  };
}

/** The dates a line runs: its quarter inside the plan's period ("P1": the whole period). */
export function lineDates(period: string, plan: Period, fiscalStart: number): Period {
  if (period === 'P1') return plan;
  const quarter = quartersOf(plan, fiscalStart).find((item) => item.label === period);
  if (!quarter) return plan;
  return { startsOn: quarter.startsOn > plan.startsOn ? quarter.startsOn : plan.startsOn, endsOn: quarter.endsOn < plan.endsOn ? quarter.endsOn : plan.endsOn };
}

export type PacedLine = { slotId: string; period: string; campaignName: string; channel: string; budget: string; forecast: string; levels: PacingLevel[] };
export type BudgetMove = { fromSlotId: string; toSlotId: string; amount: string; headroom: string; needed: string };

/** Rounded up to a whole 1,000 (a suggestion people can read), never more than `cap`. */
function roundUp(units: bigint, cap: bigint): bigint {
  const step = 1000n * 10_000n;
  const rounded = ((units + step - 1n) / step) * step;
  return rounded > cap ? cap : rounded;
}

/**
 * M03-06 suggested fix (deterministic, no model): for a line forecast over its budget, move the
 * overshoot (rounded up to 1,000) from the line of the same period with the most room left
 * (budget − forecast), when it has enough; otherwise from any period's line with enough room.
 * Null when no line has room (the alert stands alone).
 */
export function suggestMove(target: PacedLine, lines: readonly PacedLine[]): BudgetMove | null {
  const needed = toUnits(target.forecast) - toUnits(target.budget);
  if (needed <= 0n) return null;
  const room = (line: PacedLine) => toUnits(line.budget) - toUnits(line.forecast);
  const donors = lines
    .filter((line) => line.slotId !== target.slotId && !line.levels.length && room(line) >= needed)
    .sort((a, b) => Number((a.period === target.period ? 0 : 1) - (b.period === target.period ? 0 : 1)) || (room(b) > room(a) ? 1 : room(b) < room(a) ? -1 : 0));
  const donor = donors[0];
  if (!donor) return null;
  const amount = roundUp(needed, room(donor));
  return { fromSlotId: donor.slotId, toSlotId: target.slotId, amount: fromUnits(amount), headroom: fromUnits(room(donor)), needed: fromUnits(needed) };
}
