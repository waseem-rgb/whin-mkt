// Numbers and money. Digits are always Latin (0–9, as in WHIN-Finance); the grouping follows the
// company's country: India writes 12,34,567.00 (lakh/crore), everyone else 1,234,567.00.
// The currency code is always shown with an amount (requirements §11).

/** ISO country of the company (from its country pack); grouping only depends on it. */
export type Country = 'IN' | 'AE' | (string & {});

function grouping(country: Country): string {
  return country === 'IN' ? 'en-IN' : 'en-US';
}

/** A plain number: formatNumber(1234567, 'IN') → "12,34,567". */
export function formatNumber(value: number, country: Country, fractionDigits = 0): string {
  return new Intl.NumberFormat(grouping(country), {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    numberingSystem: 'latn',
  }).format(value);
}

/**
 * The digits of an amount, from an exact decimal string (money is never a float):
 * amountDigits('1234567.5', 'INR', 'IN') → "12,34,567.50". Use with whin-ui <Amount currency=…>.
 */
export function amountDigits(amount: string, currency: string, country: Country): string {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`Not a decimal amount: "${amount}"`);
  const [, minus = '', whole = '0', fraction = ''] = match;
  const decimals = currencyDecimals(currency);
  const grouped = new Intl.NumberFormat(grouping(country), { useGrouping: true, numberingSystem: 'latn' }).format(
    BigInt(whole),
  );
  const cents = decimals ? `.${fraction.padEnd(decimals, '0').slice(0, decimals)}` : '';
  return `${minus}${grouped}${cents}`;
}

/** "INR 12,34,567.50" — the code is always visible, also in Arabic and Hindi. */
export function formatMoney(amount: string, currency: string, country: Country): string {
  return `${currency} ${amountDigits(amount, currency, country)}`;
}

function currencyDecimals(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}
