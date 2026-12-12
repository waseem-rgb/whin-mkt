// M27-05: always-on holdout groups (WD-387). Pure: who is in a holdout (a stable hash of the holdout
// and the person — raising the share keeps everyone already in it), the settings' input, and what a
// period's figures say (purchase rate, revenue per person, the difference with its 95% interval, the
// lift; "not enough data yet" below 100 people or 10 buyers in either group). No database, no clock.
import type { FieldProblem } from '../../errors/api-error.js';
import { bucketOf } from '../personal/personal-rules.js';
import { liftOf } from './stats-rules.js';

export const HOLDOUT_SHARE = { min: 1, max: 20, default: 5 } as const;
export const HOLDOUT_MIN_PEOPLE = 100;
export const HOLDOUT_MIN_BUYERS = 10;
/** Fix round 1: the holdout page reads the newest periods only (older ones are counted, not read). */
export const HOLDOUT_PERIODS_SHOWN = 12;

/** In the holdout: the person's bucket for this holdout is below its share (per cent, 0.1 steps). */
export function inHoldout(holdoutId: string, contactId: string, sharePct: number): boolean {
  return bucketOf(`holdout:${holdoutId}`, contactId) < Math.round(sharePct * 100);
}

export type HoldoutInput = { enabled?: boolean; share?: number };

export function readHoldoutInput(body: unknown, problems: FieldProblem[]): HoldoutInput {
  const out: HoldoutInput = {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    problems.push({ field: 'body', code: 'field_invalid' });
    return out;
  }
  const raw = body as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (key !== 'enabled' && key !== 'share') problems.push({ field: key, code: 'field_invalid' });
  if ('enabled' in raw) {
    if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
    else problems.push({ field: 'enabled', code: 'field_invalid' });
  }
  if ('share' in raw) {
    const share = typeof raw.share === 'string' && raw.share.trim() !== '' ? Number(raw.share) : raw.share;
    if (typeof share === 'number' && Number.isFinite(share) && share >= HOLDOUT_SHARE.min && share <= HOLDOUT_SHARE.max && Math.round(share * 10) === share * 10) out.share = share;
    else problems.push({ field: 'share', code: 'holdout_share_invalid' });
  }
  return out;
}

export type GroupFigures = { people: number; buyers: number; revenue: number };

export type HoldoutReading = {
  holdout: GroupFigures & { rate: number | null; revenuePerPerson: number | null };
  rest: GroupFigures & { rate: number | null; revenuePerPerson: number | null };
  /** The rest's purchase rate minus the holdout's, with its 95% interval (what marketing adds). */
  difference: { diff: number; low: number; high: number } | null;
  /** The rest's rate over the holdout's, minus 1. */
  lift: number | null;
  enough: boolean;
  /** What is missing for a reading, when not enough. */
  missing: { holdoutPeople: number; restPeople: number; holdoutBuyers: number; restBuyers: number } | null;
  /** Uplift is proven only when the whole interval is above zero. */
  verdict: 'not_enough' | 'proven' | 'no_proof' | 'negative';
};

const per = (figures: GroupFigures) => ({ ...figures, rate: figures.people ? figures.buyers / figures.people : null, revenuePerPerson: figures.people ? Number((figures.revenue / figures.people).toFixed(2)) : null });

export function readHoldout(holdout: GroupFigures, rest: GroupFigures): HoldoutReading {
  const missing = {
    holdoutPeople: Math.max(0, HOLDOUT_MIN_PEOPLE - holdout.people),
    restPeople: Math.max(0, HOLDOUT_MIN_PEOPLE - rest.people),
    holdoutBuyers: Math.max(0, HOLDOUT_MIN_BUYERS - holdout.buyers),
    restBuyers: Math.max(0, HOLDOUT_MIN_BUYERS - rest.buyers),
  };
  const enough = Object.values(missing).every((n) => n === 0);
  const lift = liftOf({ label: 'holdout', n: holdout.people, x: holdout.buyers }, { label: 'rest', n: rest.people, x: rest.buyers });
  const difference = enough && lift ? { diff: lift.diff, low: lift.low, high: lift.high } : null;
  const verdict = !enough || !difference ? 'not_enough' : difference.low > 0 ? 'proven' : difference.high < 0 ? 'negative' : 'no_proof';
  return { holdout: per(holdout), rest: per(rest), difference, lift: enough ? (lift?.relative ?? null) : null, enough, missing: enough ? null : missing, verdict };
}
