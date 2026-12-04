// M04-03: the marketing calendar — its data, the views and the URL (view, date and filters live in
// the URL so a view can be shared and comes back after a reload).
import type { ActivityStatus, ActivityType, CampaignStatus, Utm } from './campaigns';

export const CALENDAR_VIEWS = ['month', 'week', 'agenda'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];
export type CalendarQuery = { view?: CalendarView; date?: string; channel?: string; brand?: string; campaign?: string };
export const CALENDAR_KEYS = ['view', 'date', 'channel', 'brand', 'campaign'] as const;

export type CalendarActivity = {
  id: string;
  campaignId: string;
  campaignName: string;
  brandId: string | null;
  brandName: string | null;
  type: ActivityType;
  name: string;
  status: ActivityStatus;
  startsAt: string;
  endsAt: string;
  startsOn: string;
  endsOn: string;
  owner: { id: string; name: string };
  cost: string | null;
  utm: Utm;
  can: { move: boolean };
};

export type CalendarCampaign = { id: string; name: string; status: CampaignStatus; brandId: string | null; brandName: string | null; channels: string[]; startsOn: string; endsOn: string; can: { move: boolean } };
export type Holiday = { id: string; name: Record<string, string>; kind: string; startsOn: string; endsOn: string; approximate: boolean };
export type Clash = { date: string; type: ActivityType; brandId: string | null; count: number; activityIds: string[] };

/** M12-02: a social post on the calendar, at its publishing time (company time zone, YYYY-MM-DDTHH:MM). */
export type CalendarPost = { id: string; name: string; status: string; at: string; on: string; brandId: string; brandName: string; campaign: { id: string; name: string } | null; networks: string[] };

export type CalendarEvent = { id: string; name: string; status: string; type: string; at: string; endsAt: string; on: string; brandId: string; brandName: string; campaign: { id: string; name: string } | null };

export type CalendarData = {
  from: string;
  to: string;
  today: string;
  timeZone: string;
  country: string;
  currency: string;
  numberFormat: string;
  activities: CalendarActivity[];
  /** M12-02 (older answers may not have it). */
  posts?: CalendarPost[];
  /** M14-01 (with events:view; older answers may not have it). */
  events?: CalendarEvent[];
  campaigns: CalendarCampaign[];
  holidays: Holiday[];
  clashes: Clash[];
  emptyWeeks: string[];
  rules: { clashOver: number };
  can: { edit: boolean };
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(date: string, days: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Monday of the week (weeks run Monday to Sunday, as the empty-week rule). */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/** 1–7, Monday = 1. */
export function weekdayOf(date: string): number {
  return ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

export function readCalendarQuery(params: Record<string, string | string[] | undefined>, today: string): Required<Pick<CalendarQuery, 'view' | 'date'>> & CalendarQuery {
  const view = (CALENDAR_VIEWS as readonly unknown[]).includes(params.view) ? (params.view as CalendarView) : 'month';
  const date = typeof params.date === 'string' && DATE.test(params.date) && !Number.isNaN(Date.parse(params.date)) ? params.date : today;
  const out: Required<Pick<CalendarQuery, 'view' | 'date'>> & CalendarQuery = { view, date };
  for (const key of ['channel', 'brand', 'campaign'] as const) {
    const value = params[key];
    if (typeof value === 'string' && value && /^[a-z0-9_-]{1,40}$/i.test(value)) out[key] = value;
  }
  return out;
}

export function calendarHref(query: CalendarQuery): string {
  const params = new URLSearchParams();
  for (const key of CALENDAR_KEYS) if (query[key] && !(key === 'view' && query[key] === 'month')) params.set(key, query[key]!);
  const text = params.toString();
  return `/campaigns/calendar${text ? `?${text}` : ''}`;
}

/** The days the view shows: a month as whole Monday–Sunday weeks, or one week. The list view shows the month. */
export function rangeOf(view: CalendarView, date: string): { from: string; to: string; days: string[]; monthStart: string; monthEnd: string } {
  const monthStart = `${date.slice(0, 7)}-01`;
  const next = new Date(`${monthStart}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const monthEnd = addDays(next.toISOString().slice(0, 10), -1);
  let from: string;
  let to: string;
  if (view === 'week') {
    from = mondayOf(date);
    to = addDays(from, 6);
  } else {
    from = mondayOf(monthStart);
    to = addDays(mondayOf(monthEnd), 6);
  }
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return { from, to, days, monthStart, monthEnd };
}

/** The date the Previous / Next buttons go to. */
export function stepDate(view: CalendarView, date: string, step: -1 | 1): string {
  if (view === 'week') return addDays(date, 7 * step);
  const moment = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  moment.setUTCMonth(moment.getUTCMonth() + step);
  return moment.toISOString().slice(0, 10);
}

/** The same wall-clock time, a number of days later (or earlier). */
export function shiftLocal(local: string, days: number): string {
  return `${addDays(local.slice(0, 10), days)}${local.slice(10)}`;
}

/** Does a span of days touch the range (both ends included)? */
export function overlaps(span: { startsOn: string; endsOn: string }, from: string, to: string): boolean {
  return span.startsOn <= to && span.endsOn >= from;
}
