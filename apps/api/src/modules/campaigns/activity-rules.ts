// M04-02, M04-03: a campaign's activities — reading one from a request body, the UTM tags, the
// tracked link, the schedule in the company's time zone, and the calendar's clash and empty-week
// rules. Pure (no database), so every rule is tested on its own.
import type { FieldProblem } from '../../errors/api-error.js';
import { isAmount, normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { isUuid } from '../contacts/contact-input.js';
import { isDate } from '../planning/plan-rules.js';
import { isPlainName } from './name-rules.js';

export const ACTIVITY_TYPES = ['email', 'whatsapp', 'sms', 'push', 'social', 'ad', 'landing_page', 'event'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const ACTIVITY_STATUSES = ['draft', 'scheduled', 'running', 'completed', 'cancelled'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

/**
 * Messages to people. Each must be on a channel the campaign already has, so the campaign's
 * audience was counted (and approved) with the consent filter for it. Nothing is sent from here.
 */
export const MESSAGING_TYPES: readonly ActivityType[] = ['email', 'whatsapp', 'sms', 'push'];
/** The campaign channel an activity type belongs to (campaigns.channels). */
export const CAMPAIGN_CHANNEL: Record<ActivityType, string> = {
  email: 'email',
  whatsapp: 'whatsapp',
  sms: 'sms',
  push: 'push',
  social: 'social',
  ad: 'ads',
  landing_page: 'content',
  event: 'events',
};

/** utm_source and utm_medium per channel (stable, lower-case). */
export const UTM_BY_TYPE: Record<ActivityType, { source: string; medium: string }> = {
  email: { source: 'email', medium: 'email' },
  whatsapp: { source: 'whatsapp', medium: 'messaging' },
  sms: { source: 'sms', medium: 'sms' },
  push: { source: 'push', medium: 'push' },
  social: { source: 'social', medium: 'social' },
  ad: { source: 'ads', medium: 'cpc' },
  landing_page: { source: 'website', medium: 'landing_page' },
  event: { source: 'event', medium: 'offline' },
};

export type Utm = { source: string; medium: string; campaign: string; content: string };
export const UTM_KEYS = ['source', 'medium', 'campaign', 'content'] as const;
const UTM_VALUE = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export function isUtmValue(value: unknown): value is string {
  return typeof value === 'string' && UTM_VALUE.test(value);
}

/**
 * A URL-safe, lower-case slug: Latin letters and digits, words joined by "-", at most 60
 * characters. Accents are dropped ("Café" → "cafe"); other scripts give "" (the caller falls back).
 */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/** The generated tags: source and medium from the channel, campaign from the campaign's name, content from the activity's. */
export function generateUtm(input: { type: ActivityType; campaignName: string; campaignId: string; activityName: string; activityId: string }): Utm {
  const by = UTM_BY_TYPE[input.type];
  return {
    source: by.source,
    medium: by.medium,
    campaign: slug(input.campaignName) || `campaign-${input.campaignId.slice(0, 8).toLowerCase()}`,
    content: slug(input.activityName) || `activity-${input.activityId.slice(0, 8).toLowerCase()}`,
  };
}

/** The destination link: http(s) only, no user name or password in it, at most 2,000 characters. */
export function readDestination(value: unknown): string | null | undefined {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2000) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password || !url.hostname.includes('.')) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/** The destination with the UTM tags added (tags already in the link are replaced; the #part stays). */
export function trackedUrl(destination: string | null, utm: Utm): string | null {
  if (!destination) return null;
  const url = new URL(destination);
  url.searchParams.set('utm_source', utm.source);
  url.searchParams.set('utm_medium', utm.medium);
  url.searchParams.set('utm_campaign', utm.campaign);
  url.searchParams.set('utm_content', utm.content);
  return url.toString();
}

/** Decimals a currency allows (2 for INR and AED; 3 for the Gulf dinars). */
export function currencyDecimals(currency: string): number {
  return ['KWD', 'BHD', 'OMR', 'JOD'].includes(currency) ? 3 : 2;
}

/** A cost as an exact decimal string with no more decimals than the currency allows; anything else is refused. */
export function isCost(value: unknown, currency: string): value is string {
  if (!isAmount(value)) return false;
  const fraction = value.split('.')[1] ?? '';
  return fraction.length <= currencyDecimals(currency) && toUnits(value) <= toUnits('99999999999999');
}

const LOCAL = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
/** "2026-12-05T10:30": a wall-clock time in the company's time zone. */
export function isLocalDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = LOCAL.exec(value);
  return !!match && isDate(match[1]);
}

export function dateOf(local: string): string {
  return local.slice(0, 10);
}

/** Calendar arithmetic on ISO days (no time zones involved). */
export function addDays(date: string, days: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The same wall-clock time, a number of days later (or earlier). */
export function shiftLocal(local: string, days: number): string {
  return `${addDays(dateOf(local), days)}${local.slice(10)}`;
}

/** Monday of the week a day is in (ISO weeks). */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

export type ActivityInput = {
  type?: ActivityType;
  name?: string;
  status?: ActivityStatus;
  startsAt?: string;
  endsAt?: string;
  ownerId?: string;
  cost?: string | null;
  destinationUrl?: string | null;
  utm?: Utm | null;
  reach?: number | null;
  clicks?: number | null;
  leads?: number | null;
  resultNote?: string;
};

export const ACTIVITY_FIELDS = ['type', 'name', 'status', 'startsAt', 'endsAt', 'ownerId', 'cost', 'destinationUrl', 'utm', 'reach', 'clicks', 'leads', 'resultNote'] as const;
/** What may still change once the campaign is Completed: the results only. */
export const RESULT_FIELDS = ['status', 'cost', 'reach', 'clicks', 'leads', 'resultNote'] as const;

/** Reads the fields present in the body; each wrong one is a field problem. `utm: null` = back to the generated tags. */
export function readActivityInput(body: Record<string, unknown>, currency: string, problems: FieldProblem[]): ActivityInput {
  const out: ActivityInput = {};
  const has = (key: string) => Object.hasOwn(body, key);
  if (has('type')) {
    if (!(ACTIVITY_TYPES as readonly unknown[]).includes(body.type)) problems.push({ field: 'type', code: 'invalid_choice' });
    else out.type = body.type as ActivityType;
  }
  if (has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120 || !isPlainName(name)) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
    else out.name = name;
  }
  if (has('status')) {
    if (!(ACTIVITY_STATUSES as readonly unknown[]).includes(body.status)) problems.push({ field: 'status', code: 'invalid_choice' });
    else out.status = body.status as ActivityStatus;
  }
  for (const key of ['startsAt', 'endsAt'] as const) {
    if (!has(key)) continue;
    if (isLocalDateTime(body[key])) out[key] = body[key] as string;
    else problems.push({ field: key, code: 'field_invalid' });
  }
  if (has('ownerId')) {
    if (isUuid(body.ownerId)) out.ownerId = body.ownerId;
    else problems.push({ field: 'ownerId', code: 'field_invalid' });
  }
  if (has('cost')) {
    const value = body.cost;
    if (value === null || value === '') out.cost = null;
    else if (isCost(value, currency)) out.cost = normaliseAmount(value);
    else problems.push({ field: 'cost', code: 'field_invalid' });
  }
  if (has('destinationUrl')) {
    const url = readDestination(body.destinationUrl);
    if (url === undefined) problems.push({ field: 'destinationUrl', code: 'field_invalid' });
    else out.destinationUrl = url;
  }
  if (has('utm')) {
    const utm = body.utm;
    if (utm === null) out.utm = null;
    else if (typeof utm !== 'object' || Array.isArray(utm) || Object.keys(utm).some((key) => !(UTM_KEYS as readonly string[]).includes(key))) problems.push({ field: 'utm', code: 'field_invalid' });
    else {
      const record = utm as Record<string, unknown>;
      const bad = UTM_KEYS.filter((key) => !isUtmValue(record[key]));
      for (const key of bad) problems.push({ field: `utm.${key}`, code: 'field_invalid' });
      if (!bad.length) out.utm = { source: record.source as string, medium: record.medium as string, campaign: record.campaign as string, content: record.content as string };
    }
  }
  for (const key of ['reach', 'clicks', 'leads'] as const) {
    if (!has(key)) continue;
    const value = body[key];
    if (value === null || value === '') out[key] = null;
    else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_000_000_000) out[key] = value;
    else problems.push({ field: key, code: 'field_invalid' });
  }
  if (has('resultNote')) {
    if (typeof body.resultNote !== 'string' || body.resultNote.length > 1000) problems.push({ field: 'resultNote', code: 'field_invalid' });
    else out.resultNote = body.resultNote.trim();
  }
  return out;
}

// ------------------------------------------------------------ calendar rules (M04-03)

/** A day is a clash when MORE than this many activities of one channel and one brand fall on it. */
export const CLASH_OVER = 2;

export type CalendarActivity = { id: string; type: string; brandId: string | null; status: string; startsOn: string; endsOn: string };
export type Clash = { date: string; type: string; brandId: string | null; count: number; activityIds: string[] };

/**
 * Clashes: for each day of the range, the activities (not Cancelled) running that day (start to end
 * date, inclusive), grouped by channel and brand (no brand = the whole company); a group with more
 * than CLASH_OVER is a clash.
 */
export function clashesIn(activities: readonly CalendarActivity[], from: string, to: string, over = CLASH_OVER): Clash[] {
  const groups = new Map<string, Clash>();
  for (const activity of activities) {
    if (activity.status === 'cancelled') continue;
    const first = activity.startsOn > from ? activity.startsOn : from;
    const last = activity.endsOn < to ? activity.endsOn : to;
    for (let day = first; day <= last; day = addDays(day, 1)) {
      const key = `${day}|${activity.type}|${activity.brandId ?? ''}`;
      const group = groups.get(key) ?? { date: day, type: activity.type, brandId: activity.brandId, count: 0, activityIds: [] };
      group.count += 1;
      group.activityIds.push(activity.id);
      groups.set(key, group);
    }
  }
  return [...groups.values()].filter((group) => group.count > over).sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
}

/**
 * Empty weeks: each whole Monday–Sunday week inside the range on which no activity (not Cancelled)
 * runs on any day. Returns the Mondays.
 */
export function emptyWeeksIn(activities: readonly CalendarActivity[], from: string, to: string): string[] {
  const out: string[] = [];
  let monday = mondayOf(from);
  if (monday < from) monday = addDays(monday, 7);
  for (; addDays(monday, 6) <= to; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    const busy = activities.some((activity) => activity.status !== 'cancelled' && activity.startsOn <= sunday && activity.endsOn >= monday);
    if (!busy) out.push(monday);
  }
  return out;
}
