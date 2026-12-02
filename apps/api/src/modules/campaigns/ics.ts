// M04-03: the marketing calendar as an iCalendar file (RFC 5545). Lines end with CRLF and are folded
// at 75 octets (never inside a UTF-8 character); text escapes \ ; , and new lines; each event has a
// stable UID (one per activity or campaign) and DTSTAMP in UTC; times are UTC ("Z"), all-day
// campaign spans are DATE values (DTEND the day after the last day, as the RFC says). Only campaign
// and activity facts go in: never anything about a contact.
// M04 system test (CW7): SEQUENCE (goes up when the dates, times or status change) and LAST-MODIFIED,
// so a calendar that imports the file again replaces a moved event instead of keeping the old time.

type IcsCommon = { uid: string; summary: string; description?: string; categories?: string[]; status?: 'CONFIRMED' | 'TENTATIVE' | 'CANCELLED'; sequence?: number; lastModified?: Date };
export type IcsEvent = (IcsCommon & { kind: 'timed'; start: Date; end: Date }) | (IcsCommon & { kind: 'allDay'; startsOn: string; endsOn: string });

/** TEXT value escaping (RFC 5545 3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
    // Other control characters are not allowed in TEXT.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** Folds one content line: at most 75 octets per line, continuation lines start with one space. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // The first line holds 75 octets; each continuation holds 74 after its leading space.
    const limit = parts.length === 0 ? 75 : 74;
    if (octets + size > limit) {
      parts.push(current);
      current = '';
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** 2026-12-05T04:30:00.000Z → 20261205T043000Z */
export function utcStamp(moment: Date): string {
  return moment.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function dateValue(date: string): string {
  return date.replace(/-/g, '');
}

function nextDay(date: string): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + 1);
  return moment.toISOString().slice(0, 10);
}

export function buildIcs(input: { calendarName: string; events: readonly IcsEvent[]; now?: Date }): string {
  const stamp = utcStamp(input.now ?? new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WHINERP//WHIN-MKT marketing calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escapeText(input.calendarName)}`];
  for (const event of input.events) {
    lines.push('BEGIN:VEVENT', `UID:${event.uid}`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.max(0, Math.trunc(event.sequence ?? 0))}`);
    if (event.lastModified) lines.push(`LAST-MODIFIED:${utcStamp(event.lastModified)}`);
    if (event.kind === 'timed') {
      lines.push(`DTSTART:${utcStamp(event.start)}`, `DTEND:${utcStamp(event.end.getTime() > event.start.getTime() ? event.end : new Date(event.start.getTime() + 60_000))}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${dateValue(event.startsOn)}`, `DTEND;VALUE=DATE:${dateValue(nextDay(event.endsOn))}`);
    }
    lines.push(`SUMMARY:${escapeText(event.summary)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    if (event.categories?.length) lines.push(`CATEGORIES:${event.categories.map(escapeText).join(',')}`);
    if (event.status) lines.push(`STATUS:${event.status}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
