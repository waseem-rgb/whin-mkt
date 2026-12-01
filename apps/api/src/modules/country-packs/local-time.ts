// M00-07: wall-clock time in a time zone, and the next moment a daily window opens.

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, found);
  }
  return found;
}

/** Local day, `HH:MM` and minutes since midnight of `at` in `timeZone`. */
export function localTime(at: Date, timeZone: string): { day: string; time: string; minutes: number } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((part) => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${String(hour).padStart(2, '0')}:${parts.minute}`,
    minutes: hour * 60 + minute,
  };
}

export function minutesOf(hhmm: string): number {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Minutes to wait until the window [start, end) is open, 0 when open now.
 * Start is inside, end is outside (07:00 is allowed, 21:00 is not). A window may run past
 * midnight (start after end).
 */
export function minutesUntilOpen(minutes: number, start: number, end: number): number {
  const open = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
  if (open) return 0;
  return minutes < start ? start - minutes : 24 * 60 - minutes + start;
}

/**
 * The first moment from `at` (to the minute) when the window is open in every one of `zones`,
 * or undefined when the zones never share an open minute.
 */
export function nextOpening(at: Date, zones: string[], start: number, end: number): Date | undefined {
  let candidate = new Date(at);
  // A few rounds are enough: each jump opens the window in at least one zone.
  for (let round = 0; round < 8; round += 1) {
    const wait = Math.max(...zones.map((zone) => minutesUntilOpen(localTime(candidate, zone).minutes, start, end)));
    if (wait === 0) return candidate;
    candidate = new Date(Math.floor(candidate.getTime() / 60_000) * 60_000 + wait * 60_000);
  }
  return undefined;
}
