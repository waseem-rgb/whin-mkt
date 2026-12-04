// M14-01, M14-03: the database reads and the waitlist step every events service shares. All run
// inside a company transaction the caller opened.
import type pg from 'pg';
import { type AuditService, SYSTEM } from '../audit/audit.service.js';
import type { ContactEventsService } from '../contacts/contact-events.service.js';
import type { ContactLanguage } from '../contacts/contact-input.js';
import { type EventConsent, type EventStatus, type EventType, promotable, type RegistrationState, registrationForm, registrationState } from './event-rules.js';

export type EventRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
  public_key: string;
  name: string;
  type: EventType;
  status: EventStatus;
  languages: ContactLanguage[];
  default_language: ContactLanguage;
  title: Record<string, string>;
  description: Record<string, string>;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
  venue_name: string | null;
  venue_address: string | null;
  join_url: string | null;
  capacity: number | null;
  waitlist: boolean;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  consents: EventConsent[];
  ask_phone: boolean;
  ask_company: boolean;
  sequence: number;
  published_at: Date | null;
  cancelled_at: Date | null;
  sample: boolean;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
  company_country: string;
  company_time_zone: string;
};

export const EVENT_COLUMNS = `e.id, e.tenant_id, e.brand_id, b.name AS brand_name, e.campaign_id, c.name AS campaign_name, e.public_key, e.name, e.type, e.status, e.languages, e.default_language,
  e.title, e.description, e.starts_at, e.ends_at, e.time_zone, e.venue_name, e.venue_address, e.join_url, e.capacity, e.waitlist, e.registration_opens_at, e.registration_closes_at,
  e.consents, e.ask_phone, e.ask_company, e.sequence, e.published_at, e.cancelled_at, e.sample, e.created_by_name, e.created_at, e.updated_at, co.country AS company_country, co.time_zone AS company_time_zone`;
export const EVENT_FROM = `events.events e JOIN tenant.brands b ON b.id = e.brand_id JOIN tenant.companies co ON co.id = e.tenant_id LEFT JOIN campaigns.campaigns c ON c.id = e.campaign_id`;

export async function loadEvent(client: pg.PoolClient, id: string, lock = false): Promise<EventRow | null> {
  if (lock) await client.query('SELECT 1 FROM events.events WHERE id = $1 FOR UPDATE', [id]);
  const { rows } = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} WHERE e.id = $1`, [id]);
  return rows[0] ?? null;
}

/** Confirmed registrations that take a seat (in person; every one of an online event). */
export async function seatsUsed(client: pg.PoolClient, event: Pick<EventRow, 'id' | 'type'>): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM events.registrations WHERE event_id = $1 AND status = 'confirmed' AND ($2 = 'online' OR attend_mode = 'in_person')`,
    [event.id, event.type],
  );
  return rows[0]!.n;
}

export function stateOf(event: EventRow, used: number, now: Date) {
  return registrationState(
    { status: event.status, type: event.type, capacity: event.capacity, waitlist: event.waitlist, startsAt: event.starts_at, endsAt: event.ends_at, registrationOpensAt: event.registration_opens_at, registrationClosesAt: event.registration_closes_at },
    used,
    now,
  );
}

/**
 * Places that opened (a cancellation, more capacity): the longest-waiting people move up, first
 * come first served. Call with the event row locked. Returns the registrations moved up (they get
 * the "a place opened up" email after the transaction).
 */
export async function promoteWaitlist(client: pg.PoolClient, deps: { audit: AuditService; events: ContactEventsService }, event: EventRow, now: Date): Promise<string[]> {
  if (event.status !== 'published' || now.getTime() >= event.ends_at.getTime()) return [];
  const used = await seatsUsed(client, event);
  const waiting = await client.query<{ id: string; contact_id: string | null }>(
    `SELECT id, contact_id FROM events.registrations WHERE event_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, seq FOR UPDATE`,
    [event.id],
  );
  const count = promotable(event.capacity, used, waiting.rows.length);
  const moved = waiting.rows.slice(0, count);
  for (const row of moved) {
    await client.query(`UPDATE events.registrations SET status = 'confirmed', promoted_at = $2, confirmed_at = $2, updated_at = $2 WHERE id = $1`, [row.id, now]);
    await deps.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: 'waitlisted' }, after: { status: 'confirmed', reason: 'waitlist_promoted' } });
    if (row.contact_id) await deps.events.record(client, { contactId: row.contact_id, type: 'event_registered', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, status: 'confirmed', promoted: true } });
  }
  return moved.map((row) => row.id);
}

/** Live counts of an event. */
export async function attendanceCounts(client: pg.PoolClient, event: Pick<EventRow, 'id' | 'type' | 'capacity'>) {
  const { rows } = await client.query<{
    confirmed: number;
    waitlisted: number;
    awaiting: number;
    cancelled: number;
    checked_in: number;
    walk_ins: number;
    in_person: number;
    online: number;
    in_person_checked_in: number;
    overbooked: number;
    last_check_in: Date | null;
  }>(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
            count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted,
            count(*) FILTER (WHERE status = 'awaiting_email')::int AS awaiting,
            count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL)::int AS checked_in,
            count(*) FILTER (WHERE status = 'confirmed' AND source = 'walk_in')::int AS walk_ins,
            count(*) FILTER (WHERE status = 'confirmed' AND attend_mode = 'in_person')::int AS in_person,
            count(*) FILTER (WHERE status = 'confirmed' AND attend_mode = 'online')::int AS online,
            count(*) FILTER (WHERE status = 'confirmed' AND attend_mode = 'in_person' AND checked_in_at IS NOT NULL)::int AS in_person_checked_in,
            count(*) FILTER (WHERE status = 'confirmed' AND overbooked)::int AS overbooked,
            max(checked_in_at) AS last_check_in
       FROM events.registrations WHERE event_id = $1`,
    [event.id],
  );
  const row = rows[0]!;
  const seats = event.type === 'online' ? row.confirmed : row.in_person;
  return {
    confirmed: row.confirmed,
    waitlisted: row.waitlisted,
    awaitingEmail: row.awaiting,
    cancelled: row.cancelled,
    checkedIn: row.checked_in,
    walkIns: row.walk_ins,
    inPerson: row.in_person,
    online: row.online,
    inPersonCheckedIn: row.in_person_checked_in,
    overbooked: row.overbooked,
    capacity: event.capacity,
    seatsUsed: seats,
    placesLeft: event.capacity === null ? null : Math.max(0, event.capacity - seats),
    lastCheckInAt: row.last_check_in?.toISOString() ?? null,
  };
}

/** The registration form of an event (M08 form definition). */
export function formOf(event: EventRow, state: RegistrationState) {
  return registrationForm({ type: event.type, languages: event.languages, defaultLanguage: event.default_language, consents: event.consents, askPhone: event.ask_phone, askCompany: event.ask_company, title: event.title }, state);
}

/** M10 calendar: published and draft events overlapping the range, in the person's brands (no personal data). */
export async function calendarEvents(client: pg.PoolClient, company: { brandIds: string[] | null }, query: { from: string; to: string; brand?: string; campaign?: string }, timeZone: string) {
  const params: unknown[] = [timeZone, query.from, query.to];
  const p = (value: unknown) => `$${params.push(value)}`;
  const where = [`e.status <> 'cancelled'`, `(e.starts_at AT TIME ZONE $1)::date <= $3::date`, `(e.ends_at AT TIME ZONE $1)::date >= $2::date`];
  if (company.brandIds !== null) where.push(`e.brand_id = ANY(${p(company.brandIds)}::uuid[])`);
  if (query.brand) where.push(`e.brand_id = ${p(query.brand)}::uuid`);
  if (query.campaign) where.push(`e.campaign_id = ${p(query.campaign)}::uuid`);
  const { rows } = await client.query<{ id: string; name: string; status: string; type: string; at: string; end_at: string; brand_id: string; brand_name: string; campaign_id: string | null; campaign_name: string | null }>(
    `SELECT e.id, e.name, e.status, e.type, to_char(e.starts_at AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS at, to_char(e.ends_at AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS end_at,
            e.brand_id, b.name AS brand_name, e.campaign_id, c.name AS campaign_name
       FROM events.events e JOIN tenant.brands b ON b.id = e.brand_id LEFT JOIN campaigns.campaigns c ON c.id = e.campaign_id
      WHERE ${where.join(' AND ')} ORDER BY e.starts_at LIMIT 500`,
    params,
  );
  return rows.map((row) => ({ id: row.id, name: row.name, status: row.status, type: row.type, at: row.at, endsAt: row.end_at, on: row.at.slice(0, 10), brandId: row.brand_id, brandName: row.brand_name, campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null }));
}
