// M03-04, M03-03: pure rules for spend — exact amounts (never floats, never truncated), the cost
// centre code of a budget line slot, receipt checks and the shape of a spend record.
import { AmountNotExact, normaliseAmount as toCurrencyDecimals } from '../integrations/money.js';

export const SPEND_STATUSES = ['committed', 'actual'] as const;
export type SpendStatus = (typeof SPEND_STATUSES)[number];
export type SpendSourceName = 'builtin' | 'finance';

/** Receipts: PDF, JPG or PNG up to 5 MB, checked by their first bytes. */
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export function receiptType(data: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/**
 * The WHIN-Finance cost centre / tag of a budget line slot: `mkt-<plan>-<line>` (the last 8 hex
 * digits of each id). Finance documents carrying it are matched to the line.
 */
export function costCentreCode(planId: string, slotId: string): string {
  const short = (id: string) => id.replaceAll('-', '').slice(-8).toLowerCase();
  return `mkt-${short(planId)}-${short(slotId)}`;
}

/**
 * A typed or imported amount in the company currency: digits with an optional decimal point
 * (grouping commas and spaces are ignored). More decimals than the currency allows are refused
 * when they are not zeros — never rounded. Returns the shortest exact form ("1500.5"), or null.
 */
export function readAmount(raw: unknown, currency: string): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).replace(/[,\s ]/g, '');
  if (!/^\d{1,14}(\.\d+)?$/.test(text)) return null;
  try {
    const exact = toCurrencyDecimals(text, currency).amount;
    return shortest(exact);
  } catch (error) {
    if (error instanceof AmountNotExact) return null;
    throw error;
  }
}

/** "1500.50" → "1500.5"; "1500.00" → "1500". */
export function shortest(amount: string): string {
  return amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount;
}

/** Ten-thousandths (signed) of a decimal string. */
export function units(amount: string): bigint {
  const match = /^(-)?(\d+)(?:\.(\d{1,4}))?$/.exec(amount);
  if (!match) throw new Error(`Not an amount: ${amount}`);
  const value = BigInt(match[2]!) * 10_000n + BigInt((match[3] ?? '').padEnd(4, '0'));
  return match[1] ? -value : value;
}

/** Back to the shortest decimal string. */
export function fromUnits(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const fraction = (abs % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const text = `${abs / 10_000n}${fraction ? `.${fraction}` : ''}`;
  return negative && text !== '0' ? `-${text}` : text;
}

export function sum(amounts: readonly string[]): string {
  return fromUnits(amounts.reduce((total, amount) => total + units(amount), 0n));
}

/** Dates as YYYY-MM-DD, or DD/MM/YYYY and DD-MM-YYYY from spreadsheets. */
export function readDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  let [year, month, day] = match ? [match[1], match[2], match[3]] : [undefined, undefined, undefined];
  if (!match) {
    match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    if (!match) return null;
    [day, month, year] = [match[1]!.padStart(2, '0'), match[2]!.padStart(2, '0'), match[3]];
  }
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** One spend figure, whichever source it comes from. */
export type SpendRecord = {
  origin: 'entry' | 'finance';
  id: string;
  date: string;
  amount: string;
  status: SpendStatus;
  planId: string | null;
  slotId: string | null;
  channel: string | null;
};

export type Totals = { committed: string; actual: string };

export function totalsOf(records: readonly SpendRecord[]): Totals {
  return {
    committed: sum(records.filter((record) => record.status === 'committed').map((record) => record.amount)),
    actual: sum(records.filter((record) => record.status === 'actual').map((record) => record.amount)),
  };
}

/** Finance statuses that never count (a cancelled or draft document). */
export const NOT_COUNTED = new Set(['void', 'voided', 'cancelled', 'canceled', 'draft', 'rejected', 'closed_unused']);
