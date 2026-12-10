// M25-07: the anomaly rule, on its own (no database). Yesterday is compared with the 28 days
// before it: the median is the usual level, the median absolute deviation (scaled by 1.4826 to
// match a standard deviation) the usual spread. Yesterday is flagged when it lies more than k
// spreads from the median (k by sensitivity), and only when there is enough volume to mean
// something. Robust: one odd day in the history does not move the usual range.

export type Sensitivity = 'low' | 'normal' | 'high';
export const SENSITIVITIES: readonly Sensitivity[] = ['low', 'normal', 'high'];
/** How many spreads away counts as unusual. */
export const K: Record<Sensitivity, number> = { low: 4, normal: 3, high: 2 };
/** At least this many history days with a value. */
export const MIN_HISTORY_DAYS = 14;

export type Check = { value: number; median: number; low: number; high: number; score: number; direction: 'up' | 'down' };

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Yesterday against its history. `floor` is the smallest spread that counts (so a flat history of
 * zeros does not make every 1 an alarm): a share of the median, never below `minSpread`.
 */
export function check(history: number[], value: number, sensitivity: Sensitivity, minSpread: number): Check | null {
  if (history.length < MIN_HISTORY_DAYS) return null;
  const mid = median(history);
  const mad = median(history.map((each) => Math.abs(each - mid)));
  const spread = Math.max(1.4826 * mad, 0.1 * Math.abs(mid), minSpread);
  const k = K[sensitivity];
  const low = Math.max(0, mid - k * spread);
  const high = mid + k * spread;
  if (value >= low && value <= high) return null;
  return { value, median: mid, low, high, score: Math.abs(value - mid) / spread, direction: value > mid ? 'up' : 'down' };
}
