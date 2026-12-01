// M00-07: wall-clock time in a time zone, and the exact next moment a daily window opens
// (daylight-saving changes included: local wall times are converted to real instants).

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
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, found);
  }
  return found;
}

function wallParts(at: Date, timeZone: string) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** Local day, `HH:MM` and minutes since midnight of `at` in `timeZone`. */
export function localTime(at: Date, timeZone: string): { day: string; time: string; minutes: number } {
  const p = wallParts(at, timeZone);
  const two = (n: number) => String(n).padStart(2, '0');
  return { day: `${p.year}-${two(p.month)}-${two(p.day)}`, time: `${two(p.hour)}:${two(p.minute)}`, minutes: p.hour * 60 + p.minute };
}

export function minutesOf(hhmm: string): number {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

/** How far the zone's wall clock is ahead of UTC at `at`, in milliseconds. */
function offsetAt(at: Date, timeZone: string): number {
  const p = wallParts(at, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant when the wall clock in `timeZone` shows `day` (YYYY-MM-DD) at `minutes` past midnight. */
export function instantOf(day: string, minutes: number, timeZone: string): Date {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, date, 0, minutes);
  // Two rounds settle the offset, also next to a daylight-saving change.
  let guess = wall - offsetAt(new Date(wall), timeZone);
  guess = wall - offsetAt(new Date(guess), timeZone);
  return new Date(guess);
}

/** Inside the window [start, end): start is allowed, end is not; a window may run past midnight. */
export function isOpen(at: Date, timeZone: string, start: number, end: number): boolean {
  const minutes = localTime(at, timeZone).minutes;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** The first instant at or after `at` when the window is open in `timeZone`. */
function nextOpeningIn(at: Date, timeZone: string, start: number, end: number): Date {
  if (isOpen(at, timeZone, start, end)) return at;
  const local = localTime(at, timeZone);
  let day = local.day;
  if (local.minutes >= start) {
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
  }
  const opening = instantOf(day, start, timeZone);
  // A start time that does not exist on that day (skipped by a clock change) lands in the gap; step on.
  return opening.getTime() > at.getTime() ? opening : new Date(at.getTime() + 60_000);
}

export const SEARCH_DAYS = 7;

/**
 * The first instant from `at` when the window is open in every one of `zones` (each read on its
 * own clock), or undefined when there is none within SEARCH_DAYS days.
 */
export function nextOpening(at: Date, zones: string[], start: number, end: number): Date | undefined {
  const limit = at.getTime() + SEARCH_DAYS * 24 * 60 * 60_000;
  let candidate = at;
  for (let round = 0; round < 200; round += 1) {
    const openings = zones.map((zone) => nextOpeningIn(candidate, zone, start, end));
    const latest = openings.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
    if (latest.getTime() === candidate.getTime()) return candidate;
    if (latest.getTime() > limit) return undefined;
    candidate = latest;
  }
  return undefined;
}
