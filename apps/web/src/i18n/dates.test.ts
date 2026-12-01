import { describe, expect, it } from 'vitest';
import { MESSAGES } from './catalogue';
import { formatDate, formatDateTime, monthName } from './dates';
import { translator } from './translate';

const en = translator(MESSAGES.en);
const ar = translator(MESSAGES.ar);
const hi = translator(MESSAGES.hi);

describe('dates (R3 #4): day month year, Latin digits, the company time zone', () => {
  it('writes "1 Dec 2026" and "1 Dec 2026, 14:05" in English', () => {
    expect(formatDate(en, '2026-12-01T08:35:00Z', 'Asia/Kolkata')).toBe('1 Dec 2026');
    expect(formatDateTime(en, '2026-12-01T08:35:00Z', 'Asia/Kolkata')).toBe('1 Dec 2026, 14:05');
  });

  it("uses the company's time zone, not the browser's", () => {
    // 22:30 in Dubai is the next day in India.
    expect(formatDateTime(en, '2026-12-01T18:30:00Z', 'Asia/Dubai')).toBe('1 Dec 2026, 22:30');
    expect(formatDateTime(en, '2026-12-01T18:30:00Z', 'Asia/Kolkata')).toBe('2 Dec 2026, 00:00');
  });

  it('Arabic and Hindi: month names from the catalogue, Latin digits, 24-hour time', () => {
    expect(formatDateTime(ar, '2026-12-01T08:35:00Z', 'Asia/Kolkata')).toBe('1 ديسمبر 2026، 14:05');
    expect(formatDateTime(hi, '2026-12-01T08:35:00Z', 'Asia/Kolkata')).toBe('1 दिसंबर 2026, 14:05');
    expect(formatDate(hi, '2026-03-05T00:00:00Z', 'UTC')).toBe('5 मार्च 2026');
  });

  it('month names (Company settings, R3 #2) come from the catalogue in every language', () => {
    expect(monthName(en, 4)).toBe('April');
    expect(monthName(ar, 4)).toBe('أبريل');
    expect(monthName(hi, 4)).toBe('अप्रैल');
  });
});
