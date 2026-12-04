// M17-02: send-time optimisation, the pure part (WD-220). A person's profile is how often they
// engaged (opened, clicked, read, replied) in each hour of the company's day (its time zone) over
// the last 180 days. A send picks,
// for each person:
//   1. the control group (a fixed share, chosen by a hash of the send and the person, so the same
//      person stays in the same group if the send is listed again): the chosen time, as without
//      optimisation — this is what the lift is measured against;
//   2. with at least MIN_CONTACT_SAMPLES engagements: their own best hour;
//   3. otherwise the audience's best hour (all recipients' profiles together), when the audience
//      has at least MIN_SEGMENT_SAMPLES engagements;
//   4. otherwise the chosen time ("default").
// The hour is the next occurrence on or after the chosen time (so within 24 hours). Then the
// country pack's quiet hours for that channel and category, if any, move it to the next opening.
import { createHash } from 'node:crypto';
import { instantOf, localTime, minutesOf, nextOpening } from '../country-packs/local-time.js';

export const STO_CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type StoChannel = (typeof STO_CHANNELS)[number];
export type StoGroup = 'contact' | 'segment' | 'control' | 'default';

export const MIN_CONTACT_SAMPLES = 2;
export const MIN_SEGMENT_SAMPLES = 10;
export const PROFILE_DAYS = 180;
/** Profiles older than this are worked out again before a send uses them. */
export const PROFILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type Profile = { hours: number[]; samples: number };
export type QuietWindow = { start: string; end: string; timeZone: string };

/** The busiest hour (the earliest on a tie), or null without any engagement. */
export function bestHour(hours: readonly number[]): number | null {
  let best: number | null = null;
  for (let hour = 0; hour < 24; hour += 1) {
    if ((hours[hour] ?? 0) > 0 && (best === null || hours[hour]! > hours[best]!)) best = hour;
  }
  return best;
}

export function emptyHours(): number[] {
  return Array.from({ length: 24 }, () => 0);
}

/** Adds profiles hour by hour (the audience's profile). */
export function sumHours(profiles: Iterable<Profile>): Profile {
  const hours = emptyHours();
  let samples = 0;
  for (const profile of profiles) {
    for (let hour = 0; hour < 24; hour += 1) hours[hour]! += profile.hours[hour] ?? 0;
    samples += profile.samples;
  }
  return { hours, samples };
}

/** The first instant on or after `at` when the clock in `timeZone` shows `hour`:00. */
export function nextLocalHour(at: Date, hour: number, timeZone: string): Date {
  const today = localTime(at, timeZone).day;
  const candidate = instantOf(today, hour * 60, timeZone);
  if (candidate.getTime() >= at.getTime()) return candidate;
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return instantOf(next.toISOString().slice(0, 10), hour * 60, timeZone);
}

/** In the control group? A stable hash of the send and the person against the percentage. */
export function inControl(sendId: string, contactId: string, percent: number): boolean {
  if (percent <= 0) return false;
  const digest = createHash('sha256').update(`${sendId}:${contactId}`).digest();
  return digest.readUInt16BE(0) % 100 < percent;
}

/**
 * Moves `at` into the quiet-hours windows (unchanged when open, or when no window applies). CW-5:
 * with several windows the time must sit inside every one of them (the strictest wins).
 */
export function respectQuietHours(at: Date, windows: QuietWindow | readonly QuietWindow[] | null): { at: Date; moved: boolean } {
  const list = windows === null ? [] : Array.isArray(windows) ? (windows as readonly QuietWindow[]) : [windows as QuietWindow];
  if (!list.length) return { at, moved: false };
  let candidate = at;
  for (let round = 0; round < 200; round += 1) {
    let changed = false;
    for (const window of list) {
      const next = nextOpening(candidate, [window.timeZone], minutesOf(window.start), minutesOf(window.end));
      // No opening within the search: leave the time as asked (the sending gate still checks the pack).
      if (!next) return { at, moved: false };
      if (next.getTime() !== candidate.getTime()) {
        candidate = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { at: candidate, moved: candidate.getTime() !== at.getTime() };
}

export type Planned = { due: Date; group: StoGroup; moved: boolean };

/** One person's send time. */
export function planOne(input: { sendId: string; contactId: string; at: Date; profile: Profile | undefined; audience: Profile; controlPercent: number; windows: readonly QuietWindow[]; timeZone: string }): Planned {
  let due = input.at;
  let group: StoGroup = 'default';
  if (inControl(input.sendId, input.contactId, input.controlPercent)) group = 'control';
  else if (input.profile && input.profile.samples >= MIN_CONTACT_SAMPLES && bestHour(input.profile.hours) !== null) {
    group = 'contact';
    due = nextLocalHour(input.at, bestHour(input.profile.hours)!, input.timeZone);
  } else if (input.audience.samples >= MIN_SEGMENT_SAMPLES && bestHour(input.audience.hours) !== null) {
    group = 'segment';
    due = nextLocalHour(input.at, bestHour(input.audience.hours)!, input.timeZone);
  }
  const quiet = respectQuietHours(due, input.windows);
  return { due: quiet.at, group, moved: quiet.moved };
}

/** Rates with a stated denominator: opened of sent, one decimal, rounded half up in whole numbers. */
export function rateText(part: number, whole: number): string | null {
  if (!whole) return null;
  const tenths = Math.floor((part * 1000 + Math.floor(whole / 2)) / whole);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** The lift in percentage points (optimised − control), or null while either group is too small. */
export const MIN_GROUP_FOR_LIFT = 20;
export function liftPoints(optimised: { sent: number; opened: number }, control: { sent: number; opened: number }): string | null {
  if (optimised.sent < MIN_GROUP_FOR_LIFT || control.sent < MIN_GROUP_FOR_LIFT) return null;
  // In thousandths of a percent point, rounded half away from zero, shown with one decimal.
  const diff = (optimised.opened * control.sent - control.opened * optimised.sent) * 1000;
  const denominator = optimised.sent * control.sent;
  const sign = diff < 0 ? -1 : 1;
  const tenths = sign * Math.floor((Math.abs(diff) + Math.floor(denominator / 2)) / denominator);
  const abs = Math.abs(tenths);
  return `${tenths < 0 ? '-' : ''}${Math.floor(abs / 10)}.${abs % 10}`;
}
