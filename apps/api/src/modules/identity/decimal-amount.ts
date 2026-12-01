// M00-05: money amounts as decimal strings ("1500", "1500.50"), compared exactly in ten-thousandths
// (BigInt), never as floats. Up to 15 whole digits and 4 decimals, as numeric(18,4) in the database.

const AMOUNT = /^\d{1,14}(\.\d{1,4})?$/;
const SCALE = 4;

export function isAmount(value: unknown): value is string {
  return typeof value === 'string' && AMOUNT.test(value);
}

/** "1500.5" → 15005000n (ten-thousandths). */
export function toUnits(amount: string): bigint {
  if (!isAmount(amount)) throw new Error(`Not an amount: ${amount}`);
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole!) * 10n ** BigInt(SCALE) + BigInt(fraction.padEnd(SCALE, '0'));
}

/** -1, 0 or 1. */
export function compareAmounts(a: string, b: string): number {
  const difference = toUnits(a) - toUnits(b);
  return difference === 0n ? 0 : difference < 0n ? -1 : 1;
}

/** The database's numeric(18,4) text ("1500.0000") in its shortest form ("1500"). */
export function normaliseAmount(amount: string): string {
  const units = toUnits(amount);
  const scale = 10n ** BigInt(SCALE);
  const whole = units / scale;
  const fraction = (units % scale).toString().padStart(SCALE, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}
