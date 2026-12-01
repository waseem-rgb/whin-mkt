// M00 system test (R3 #4): the one way the web app writes dates and times. Day, month name, year
// ("1 Dec 2026", "1 Dec 2026, 14:05") in English, Arabic and Hindi alike, Latin digits, 24-hour
// time, always in the COMPANY's time zone (never the browser's). Month names come from the
// message catalogue, not from the browser's or server's date library, so the server and the
// browser always write the same text (no hydration mismatch).
import type { Translate } from './translate';

type Parts = { year: string; month: number; day: string; hour: string; minute: string };

const partFormats = new Map<string, Intl.DateTimeFormat>();

/** Year, month, day, hour and minute of `value` in `timeZone`, as Latin digits. */
function partsOf(value: Date | string, timeZone: string): Parts {
  let format = partFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      numberingSystem: 'latn',
    });
    partFormats.set(timeZone, format);
  }
  const found: Record<string, string> = {};
  for (const part of format.formatToParts(typeof value === 'string' ? new Date(value) : value)) found[part.type] = part.value;
  return {
    year: found.year ?? '',
    month: Number(found.month),
    day: found.day ?? '',
    hour: (found.hour ?? '00').padStart(2, '0'),
    minute: (found.minute ?? '00').padStart(2, '0'),
  };
}

/** "1 Dec 2026" in the company's time zone. */
export function formatDate(t: Translate, value: Date | string, timeZone: string): string {
  const parts = partsOf(value, timeZone);
  return dateText(t, parts);
}

/** "1 Dec 2026, 14:05" in the company's time zone. */
export function formatDateTime(t: Translate, value: Date | string, timeZone: string): string {
  const parts = partsOf(value, timeZone);
  return t('date.dateTime', { date: dateText(t, parts), time: `${parts.hour}:${parts.minute}` });
}

/** A month's full name ("December"), 1–12. */
export function monthName(t: Translate, month: number): string {
  return t(`date.month.${month}` as Parameters<Translate>[0]);
}

function dateText(t: Translate, parts: Parts): string {
  return t('date.date', {
    day: parts.day,
    month: t(`date.monthShort.${parts.month}` as Parameters<Translate>[0]),
    year: parts.year,
  });
}
