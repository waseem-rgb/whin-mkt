// M00-10: money from WHIN-Finance into the normalised shape every FinanceLink returns.
// WHIN-Finance's public API writes amounts as flat decimal strings with 4 decimals ("354000.0000")
// next to a `currency` field. The adapter turns each into { amount, currency } with the
// currency's own decimals ("354000.00" INR, "1.250" KWD), dropping only zeros. A non-zero digit
// beyond the currency's decimals is refused, never rounded (the same rule as the web's
// apps/web/src/i18n/format.ts). Money is never a floating-point number.
import type { Money } from './link-types.js';

/** Decimals of a currency (ISO 4217): INR, AED 2; KWD, BHD, OMR, JOD 3. */
export function currencyDecimals(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export class AmountNotExact extends Error {
  override name = 'AmountNotExact';
}

/** "354000.0000" + "INR" → { amount: "354000.00", currency: "INR" }. Throws on anything else. */
export function normaliseAmount(raw: string, currency: string): Money {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match || !/^[A-Z]{3}$/.test(currency)) throw new AmountNotExact(`Not an amount: "${raw}" ${currency}`);
  const [, minus = '', whole = '0', fraction = ''] = match;
  const decimals = currencyDecimals(currency);
  if (/[1-9]/.test(fraction.slice(decimals))) throw new AmountNotExact(`${raw} has more decimals than ${currency} allows (${decimals})`);
  const cents = decimals ? `.${fraction.padEnd(decimals, '0').slice(0, decimals)}` : '';
  const zero = !/[1-9]/.test(whole + fraction);
  return { amount: `${zero ? '' : minus}${BigInt(whole).toString()}${cents}`, currency };
}
