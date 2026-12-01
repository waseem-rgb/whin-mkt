// Numbers and money. Digits are always Latin (0–9, as in WHIN-Finance); the grouping follows the
// company's number-format setting (M00-04): lakh writes 12,34,567.00 (lakh/crore), international
// 1,234,567.00. A new company's setting comes from its country (India: lakh).
// The currency code is always shown with an amount (requirements §11).

/** The company's number-format setting. */
export type NumberFormat = 'lakh' | 'international';
/** ISO country of the company: where only the country is known, it picks the default format. */
export type Country = 'IN' | 'AE' | (string & {});

/** A company's number format, or a country (its default format). */
export type Grouping = NumberFormat | Country;

export function defaultNumberFormat(country: Country): NumberFormat {
  return country === 'IN' ? 'lakh' : 'international';
}

function grouping(choice: Grouping): string {
  const format = choice === 'lakh' || choice === 'international' ? choice : defaultNumberFormat(choice);
  return format === 'lakh' ? 'en-IN' : 'en-US';
}

/** A plain number: formatNumber(1234567, 'IN') → "12,34,567". */
export function formatNumber(value: number, country: Grouping, fractionDigits = 0): string {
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
export function amountDigits(amount: string, currency: string, country: Grouping): string {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`Not a decimal amount: "${amount}"`);
  const [, minus = '', whole = '0', fraction = ''] = match;
  const decimals = currencyDecimals(currency);
  // A display helper never changes a money value: only zeros may be added or dropped.
  if (/[1-9]/.test(fraction.slice(decimals))) {
    throw new Error(`${amount} has more decimals than ${currency} allows (${decimals}); round it where it is calculated`);
  }
  const grouped = new Intl.NumberFormat(grouping(country), { useGrouping: true, numberingSystem: 'latn' }).format(
    BigInt(whole),
  );
  const cents = decimals ? `.${fraction.padEnd(decimals, '0').slice(0, decimals)}` : '';
  // "-0.00" is zero: no minus sign (it would be painted as a negative).
  const isZero = !/[1-9]/.test(whole + fraction);
  return `${isZero ? '' : minus}${grouped}${cents}`;
}

/**
 * "INR 12,34,567.50" — the code is always visible, also in Arabic and Hindi. For plain text only
 * (CSV, emails): screens use whin-ui <Amount value={amountDigits(…)} currency=…>, which keeps the
 * amount left to right inside Arabic text.
 */
export function formatMoney(amount: string, currency: string, country: Grouping): string {
  return `${currency} ${amountDigits(amount, currency, country)}`;
}

function currencyDecimals(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}
