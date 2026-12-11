// M20-11: the Send Governor's rules as pure functions (no database): which messages count under the
// caps, the person's local quiet hours and when they end, and the decision for one message given
// what the person already got. GovernorService runs them under a per-person lock (WD-303).
import { isOpen, localTime, minutesOf, nextOpening } from '../country-packs/local-time.js';
import type { Category } from '../country-packs/pack-types.js';

/** Every channel the Governor knows: the country-pack channels plus M20's new ones. */
export const GOVERNOR_CHANNELS = ['email', 'sms', 'whatsapp', 'push', 'rcs', 'inapp', 'voice', 'mail'] as const;
export type GovernorChannel = (typeof GOVERNOR_CHANNELS)[number];

/** Marketing messages count under the caps and wait out quiet hours; service ones do not. */
const MARKETING: readonly Category[] = ['promotional', 'marketing', 'service-explicit'];
export const isMarketing = (category: Category): boolean => MARKETING.includes(category);

export const GOVERNOR_CODES = ['governor_cap_day', 'governor_cap_week', 'governor_cap_channel', 'governor_quiet_hours', 'governor_duplicate'] as const;
export type GovernorCode = (typeof GOVERNOR_CODES)[number];

export type SendRules = {
  /** Off: only duplicates (same message key) are refused; the counts are still kept. */
  enabled: boolean;
  /** Marketing messages per person across ALL channels in any 24 hours / 7 days; null = no cap. */
  perDay: number | null;
  perWeek: number | null;
  /** Optional per-channel caps per 24 hours. */
  channelPerDay: Partial<Record<GovernorChannel, number>>;
  /** Quiet hours in the person's own time zone (HH:MM; a start after the end runs overnight). */
  quietHours: { start: string; end: string } | null;
  /** The same message key to the same person within this many hours goes once (0 = off). */
  dedupHours: number;
};

/** The recommended rules, shown until a company saves its own (WD-303). Off until switched on. */
export const RECOMMENDED_RULES: SendRules = { enabled: false, perDay: 3, perWeek: 10, channelPerDay: {}, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 };

export type History = {
  /** Marketing messages the person was given in the last 24 hours / 7 days (all channels). */
  day: number;
  week: number;
  /** Per channel, last 24 hours. */
  channelDay: Partial<Record<string, number>>;
  /** A message with the same key went out within the dedup window. */
  duplicate: boolean;
};

export type Verdict = { decision: 'allow' | 'defer' | 'block'; code: GovernorCode | null; nextAt: Date | null; params: Record<string, string | number> };

export const isClock = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Inside the quiet hours [start, end) on the person's clock. */
export function inQuietHours(at: Date, timeZone: string, quiet: { start: string; end: string }): boolean {
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  return start !== end && isOpen(at, timeZone, start, end);
}

/** When the quiet hours end: the next opening of the sending window [end, start). */
export function quietEnds(at: Date, timeZone: string, quiet: { start: string; end: string }): Date {
  return nextOpening(at, [timeZone], minutesOf(quiet.end), minutesOf(quiet.start)) ?? new Date(at.getTime() + 24 * 60 * 60_000);
}

/** The decision for one message. Service messages: only duplicates; marketing: the caps and quiet hours too. */
export function decide(input: { category: Category; channel: string; timeZone: string; at: Date }, rules: SendRules, history: History): Verdict {
  const verdict = (decision: Verdict['decision'], code: GovernorCode | null, params: Verdict['params'] = {}, nextAt: Date | null = null): Verdict => ({ decision, code, nextAt, params });
  if (history.duplicate) return verdict('block', 'governor_duplicate', { hours: rules.dedupHours });
  if (!rules.enabled || !isMarketing(input.category)) return verdict('allow', null);
  if (rules.perDay !== null && history.day >= rules.perDay) return verdict('block', 'governor_cap_day', { cap: rules.perDay, count: history.day });
  if (rules.perWeek !== null && history.week >= rules.perWeek) return verdict('block', 'governor_cap_week', { cap: rules.perWeek, count: history.week });
  const channelCap = rules.channelPerDay[input.channel as GovernorChannel];
  if (channelCap !== undefined && (history.channelDay[input.channel] ?? 0) >= channelCap) return verdict('block', 'governor_cap_channel', { cap: channelCap, channel: input.channel });
  if (rules.quietHours && inQuietHours(input.at, input.timeZone, rules.quietHours)) {
    const next = quietEnds(input.at, input.timeZone, rules.quietHours);
    const local = localTime(next, input.timeZone);
    return verdict('defer', 'governor_quiet_hours', { start: rules.quietHours.start, end: rules.quietHours.end, timeZone: input.timeZone, nextAllowedAt: next.toISOString(), nextAllowedLocal: `${local.day} ${local.time}` }, next);
  }
  return verdict('allow', null);
}

/** Checks a PUT body of send rules; returns the rules or the problem fields. */
export function parseRules(body: unknown): { rules: SendRules | null; problems: { field: string; code: 'field_invalid' | 'field_required' }[] } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const problems: { field: string; code: 'field_invalid' | 'field_required' }[] = [];
  const cap = (field: string, value: unknown, max: number): number | null => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) problems.push({ field, code: 'field_invalid' });
    return typeof value === 'number' ? value : null;
  };
  if (typeof input.enabled !== 'boolean') problems.push({ field: 'enabled', code: input.enabled === undefined ? 'field_required' : 'field_invalid' });
  const perDay = cap('perDay', input.perDay, 50);
  const perWeek = cap('perWeek', input.perWeek, 200);
  if (perDay !== null && perWeek !== null && perWeek < perDay) problems.push({ field: 'perWeek', code: 'field_invalid' });
  const channelPerDay: SendRules['channelPerDay'] = {};
  if (input.channelPerDay !== undefined && input.channelPerDay !== null) {
    if (typeof input.channelPerDay !== 'object' || Array.isArray(input.channelPerDay)) problems.push({ field: 'channelPerDay', code: 'field_invalid' });
    else
      for (const [channel, value] of Object.entries(input.channelPerDay as Record<string, unknown>)) {
        if (!(GOVERNOR_CHANNELS as readonly string[]).includes(channel)) problems.push({ field: `channelPerDay.${channel}`, code: 'field_invalid' });
        else {
          const number = cap(`channelPerDay.${channel}`, value, 50);
          if (number !== null) channelPerDay[channel as GovernorChannel] = number;
        }
      }
  }
  let quietHours: SendRules['quietHours'] = null;
  if (input.quietHours !== undefined && input.quietHours !== null) {
    const quiet = input.quietHours as Record<string, unknown>;
    if (!isClock(quiet?.start)) problems.push({ field: 'quietHours.start', code: 'field_invalid' });
    if (!isClock(quiet?.end)) problems.push({ field: 'quietHours.end', code: 'field_invalid' });
    if (isClock(quiet?.start) && quiet.start === quiet.end) problems.push({ field: 'quietHours.end', code: 'field_invalid' });
    if (isClock(quiet?.start) && isClock(quiet?.end)) quietHours = { start: quiet.start, end: quiet.end };
  }
  const dedupHours = input.dedupHours ?? 24;
  if (typeof dedupHours !== 'number' || !Number.isInteger(dedupHours) || dedupHours < 0 || dedupHours > 168) problems.push({ field: 'dedupHours', code: 'field_invalid' });
  if (problems.length) return { rules: null, problems };
  return { rules: { enabled: input.enabled as boolean, perDay, perWeek, channelPerDay, quietHours, dedupHours: dedupHours as number }, problems };
}
