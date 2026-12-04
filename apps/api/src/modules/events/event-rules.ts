// M14-01, M14-03: what an event is made of and the rules around it, as pure functions (no database),
// unit-tested in event-rules.test.ts:
//  - the event input (type, times in the event's own zone, venue / join link, capacity, waitlist,
//    registration window, consent purposes) checked on create and change;
//  - the registration state (open, waitlist only, full, not open yet, closed) and where a new
//    registration goes (a place, the waitlist or nowhere): a "seat" is an in-person place (in-person
//    events, the in-person half of a hybrid event) or an online place of an online event;
//  - the registration form, built from the M08 form rules (same field checks, same consent words);
//  - tickets: a signed code per registration (HMAC of the company, registration and ticket version
//    with the API secret), shown as a QR; only its SHA-256 is stored and sent to check-in devices.
//    The QR holds "WHIN-T1:<code>": no name, no email, nothing personal (WD-191);
//  - the registrant's own link (ticket page, calendar file, cancel): signed the same way;
//  - the calendar invite (RFC 5545 / 5546): UTC times, a stable UID per registration, SEQUENCE,
//    METHOD:REQUEST when sent or changed and METHOD:CANCEL when cancelled; Google / Outlook links.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FieldProblem } from '../../errors/api-error.js';
import { escapeText, foldLine, utcStamp } from '../campaigns/ics.js';
import { isLocalDateTime } from '../campaigns/activity-rules.js';
import { CONTACT_LANGUAGES, type ContactLanguage } from '../contacts/contact-input.js';
import { instantOf, localTime, minutesOf } from '../country-packs/local-time.js';
import { isValidTimeZone } from '../country-packs/data-checks.js';
import type { FormDefinition, FormField, LocalText } from '../leads/form-rules.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
export { ticketCode, ticketHash } from './ticket-code.js';

export const EVENT_TYPES = ['in_person', 'online', 'hybrid'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const EVENT_STATUSES = ['draft', 'published', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const ATTEND_MODES = ['in_person', 'online'] as const;
export type AttendMode = (typeof ATTEND_MODES)[number];
export const EVENT_CONSENTS = ['email', 'whatsapp', 'sms'] as const;
export type EventConsent = (typeof EVENT_CONSENTS)[number];
export const REGISTRATION_STATUSES = ['awaiting_email', 'confirmed', 'waitlisted', 'cancelled'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];
export const EVENT_LIMITS = { name: 120, title: 160, description: 4000, venueName: 200, venueAddress: 500, joinUrl: 1000, capacity: 100_000 } as const;
/** The seconds a person needs at least to fill the registration form (spam check, M08 rule). */
export const EVENT_MIN_SECONDS = 3;

export type EventInput = {
  brandId: string;
  campaignId: string | null;
  name: string;
  type: EventType;
  languages: ContactLanguage[];
  defaultLanguage: ContactLanguage;
  title: LocalText;
  description: LocalText;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  venueName: string | null;
  venueAddress: string | null;
  joinUrl: string | null;
  capacity: number | null;
  waitlist: boolean;
  registrationOpensAt: Date | null;
  registrationClosesAt: Date | null;
  consents: EventConsent[];
  askPhone: boolean;
  askCompany: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** "2026-12-18T18:30" in a zone → the instant. */
export function zonedInstant(local: string, timeZone: string): Date {
  return instantOf(local.slice(0, 10), minutesOf(local.slice(11, 16)), timeZone);
}

/** The instant as "YYYY-MM-DDTHH:MM" on the zone's wall clock. */
export function wallClock(at: Date, timeZone: string): string {
  const local = localTime(at, timeZone);
  return `${local.day}T${local.time}`;
}

/** Only https join links (no user name / password); anything else is refused. */
export function readJoinUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > EVENT_LIMITS.joinUrl || /[\s<>"'`\\]/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function localText(raw: unknown, field: string, max: number, problems: FieldProblem[]): LocalText {
  if (raw === undefined || raw === null) return {};
  if (!isObject(raw)) {
    problems.push({ field, code: 'field_invalid' });
    return {};
  }
  const out: LocalText = {};
  for (const [language, text] of Object.entries(raw)) {
    if (!(CONTACT_LANGUAGES as readonly string[]).includes(language) || (text !== null && text !== undefined && typeof text !== 'string')) {
      problems.push({ field: `${field}.${language}`, code: 'field_invalid' });
      continue;
    }
    const value = (text ?? '').trim();
    if (!value) continue;
    if (value.length > max) problems.push({ field: `${field}.${language}`, code: 'field_too_long' });
    else out[language as ContactLanguage] = value;
  }
  return out;
}

function optionalText(raw: unknown, field: string, max: number, problems: FieldProblem[]): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    problems.push({ field, code: 'field_invalid' });
    return null;
  }
  const value = raw.trim();
  if (value.length > max) problems.push({ field, code: 'field_too_long' });
  return value || null;
}

/**
 * The event as typed on the event screen. Times are wall-clock "YYYY-MM-DDTHH:MM" in the event's
 * zone (default: the company's). Publishing needs more (a title, a venue or a join link): see
 * `publishProblems`.
 */
export function readEventInput(raw: unknown, companyTimeZone: string): { input: EventInput; problems: FieldProblem[] } {
  const body = isObject(raw) ? raw : {};
  const problems: FieldProblem[] = [];
  const brandId = typeof body.brandId === 'string' && UUID.test(body.brandId) ? body.brandId.toLowerCase() : '';
  if (!brandId) problems.push({ field: 'brandId', code: 'field_required' });
  let campaignId: string | null = null;
  if (body.campaignId !== undefined && body.campaignId !== null && body.campaignId !== '') {
    if (typeof body.campaignId === 'string' && UUID.test(body.campaignId)) campaignId = body.campaignId.toLowerCase();
    else problems.push({ field: 'campaignId', code: 'field_invalid' });
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) problems.push({ field: 'name', code: 'field_required' });
  else if (name.length > EVENT_LIMITS.name) problems.push({ field: 'name', code: 'field_too_long' });
  const type = (EVENT_TYPES as readonly unknown[]).includes(body.type) ? (body.type as EventType) : 'in_person';
  if (body.type !== undefined && !(EVENT_TYPES as readonly unknown[]).includes(body.type)) problems.push({ field: 'type', code: 'invalid_choice' });
  const languages = Array.isArray(body.languages) ? [...new Set(body.languages)] : ['en'];
  if (!languages.length || languages.some((language) => !(CONTACT_LANGUAGES as readonly unknown[]).includes(language))) problems.push({ field: 'languages', code: 'invalid_choice' });
  const cleanLanguages = (languages.filter((language) => (CONTACT_LANGUAGES as readonly unknown[]).includes(language)) as ContactLanguage[]).slice(0, 3);
  const defaultLanguage = (cleanLanguages as unknown[]).includes(body.defaultLanguage) ? (body.defaultLanguage as ContactLanguage) : (cleanLanguages[0] ?? 'en');
  const title = localText(body.title, 'title', EVENT_LIMITS.title, problems);
  const description = localText(body.description, 'description', EVENT_LIMITS.description, problems);
  const timeZone = body.timeZone === undefined || body.timeZone === null || body.timeZone === '' ? companyTimeZone : body.timeZone;
  if (typeof timeZone !== 'string' || !isValidTimeZone(timeZone)) problems.push({ field: 'timeZone', code: 'invalid_choice' });
  const zone = typeof timeZone === 'string' && isValidTimeZone(timeZone) ? timeZone : companyTimeZone;
  const time = (key: string, required: boolean): Date | null => {
    const value = body[key];
    if (value === undefined || value === null || value === '') {
      if (required) problems.push({ field: key, code: 'field_required' });
      return null;
    }
    if (!isLocalDateTime(value)) {
      problems.push({ field: key, code: 'field_invalid' });
      return null;
    }
    return zonedInstant(value, zone);
  };
  const startsAt = time('startsLocal', true);
  const endsAt = time('endsLocal', true);
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) problems.push({ field: 'endsLocal', code: 'event_ends_before_start' });
  const venueName = optionalText(body.venueName, 'venueName', EVENT_LIMITS.venueName, problems);
  const venueAddress = optionalText(body.venueAddress, 'venueAddress', EVENT_LIMITS.venueAddress, problems);
  let joinUrl: string | null = null;
  if (body.joinUrl !== undefined && body.joinUrl !== null && body.joinUrl !== '') {
    joinUrl = readJoinUrl(body.joinUrl);
    if (!joinUrl) problems.push({ field: 'joinUrl', code: 'event_join_url_invalid' });
  }
  let capacity: number | null = null;
  if (body.capacity !== undefined && body.capacity !== null && body.capacity !== '') {
    const value = typeof body.capacity === 'string' ? Number(body.capacity) : body.capacity;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > EVENT_LIMITS.capacity) problems.push({ field: 'capacity', code: 'event_capacity_invalid' });
    else capacity = value;
  }
  const waitlist = body.waitlist === undefined ? true : body.waitlist === true;
  const registrationOpensAt = time('registrationOpensLocal', false);
  const registrationClosesAt = time('registrationClosesLocal', false);
  if (registrationOpensAt && registrationClosesAt && registrationClosesAt.getTime() <= registrationOpensAt.getTime()) problems.push({ field: 'registrationClosesLocal', code: 'event_window_invalid' });
  if (registrationClosesAt && endsAt && registrationClosesAt.getTime() > endsAt.getTime()) problems.push({ field: 'registrationClosesLocal', code: 'event_window_invalid' });
  const consents = Array.isArray(body.consents) ? [...new Set(body.consents)] : ['email'];
  if (consents.some((purpose) => !(EVENT_CONSENTS as readonly unknown[]).includes(purpose))) problems.push({ field: 'consents', code: 'invalid_choice' });
  const cleanConsents = consents.filter((purpose): purpose is EventConsent => (EVENT_CONSENTS as readonly unknown[]).includes(purpose));
  const askPhone = body.askPhone === undefined ? true : body.askPhone === true;
  // M08 rule: WhatsApp or SMS consent needs the phone number on the form.
  if (cleanConsents.some((purpose) => purpose !== 'email') && !askPhone) problems.push({ field: 'consents', code: 'form_consent_needs_phone' });
  return {
    input: {
      brandId,
      campaignId,
      name,
      type,
      languages: cleanLanguages.length ? cleanLanguages : ['en'],
      defaultLanguage,
      title,
      description,
      startsAt: startsAt ?? new Date(0),
      endsAt: endsAt ?? new Date(0),
      timeZone: zone,
      venueName,
      venueAddress,
      joinUrl,
      capacity,
      waitlist,
      registrationOpensAt,
      registrationClosesAt,
      consents: cleanConsents,
      askPhone,
      askCompany: body.askCompany === true,
    },
    problems,
  };
}

/** What a published event must have: a title in its default language, a venue (in person / hybrid), a join link (online / hybrid). */
export function publishProblems(event: Pick<EventInput, 'type' | 'title' | 'defaultLanguage' | 'venueAddress' | 'joinUrl'>): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (!event.title[event.defaultLanguage]) problems.push({ field: `title.${event.defaultLanguage}`, code: 'field_required' });
  if (event.type !== 'online' && !event.venueAddress) problems.push({ field: 'venueAddress', code: 'event_venue_required' });
  if (event.type !== 'in_person' && !event.joinUrl) problems.push({ field: 'joinUrl', code: 'event_join_url_required' });
  return problems;
}

// ------------------------------------------------------------------ seats, waitlist, window

/** Whether a registration takes one of the event's limited places. */
export function takesSeat(type: EventType, mode: AttendMode): boolean {
  return type === 'online' || mode === 'in_person';
}

/** The mode a registration has when the event offers only one. */
export function modeFor(type: EventType, asked: unknown): AttendMode | null {
  if (type === 'in_person') return 'in_person';
  if (type === 'online') return 'online';
  return asked === 'in_person' || asked === 'online' ? asked : null;
}

export type WindowEvent = { status: EventStatus; startsAt: Date; endsAt: Date; registrationOpensAt: Date | null; registrationClosesAt: Date | null };

/** When registration closes: its own time, else when the event ends (late joiners of a webinar). */
export function closesAt(event: WindowEvent): Date {
  return event.registrationClosesAt ?? event.endsAt;
}

export type RegistrationState = 'draft' | 'cancelled' | 'not_open_yet' | 'closed' | 'open' | 'waitlist' | 'full';

/** What the event page offers now. `seatsUsed` counts confirmed seat-taking registrations. */
export function registrationState(event: WindowEvent & { type: EventType; capacity: number | null; waitlist: boolean }, seatsUsed: number, now: Date): RegistrationState {
  if (event.status === 'draft') return 'draft';
  if (event.status === 'cancelled') return 'cancelled';
  if (event.registrationOpensAt && now.getTime() < event.registrationOpensAt.getTime()) return 'not_open_yet';
  if (now.getTime() >= closesAt(event).getTime()) return 'closed';
  if (event.capacity === null || seatsUsed < event.capacity) return 'open';
  // Hybrid: the online half is never full.
  if (event.type === 'hybrid') return event.waitlist ? 'waitlist' : 'open';
  return event.waitlist ? 'waitlist' : 'full';
}

/** Where a new registration goes: a place, the waitlist, or nowhere (full). */
export function placeFor(event: { type: EventType; capacity: number | null; waitlist: boolean }, mode: AttendMode, seatsUsed: number): 'confirmed' | 'waitlisted' | 'full' {
  if (!takesSeat(event.type, mode) || event.capacity === null || seatsUsed < event.capacity) return 'confirmed';
  return event.waitlist ? 'waitlisted' : 'full';
}

/** How many from the waitlist move up now (first come, first served). */
export function promotable(capacity: number | null, seatsUsed: number, waiting: number): number {
  if (waiting <= 0) return 0;
  if (capacity === null) return waiting;
  return Math.max(0, Math.min(waiting, capacity - seatsUsed));
}

/** A walk-in: allowed while there is a place; above capacity only with overbooking by a manager. */
export function walkInAllowed(capacity: number | null, seatsUsed: number, overbook: boolean, mayOverbook: boolean): 'ok' | 'overbooked' | 'full' | 'not_allowed' {
  if (capacity === null || seatsUsed < capacity) return 'ok';
  if (!overbook) return 'full';
  return mayOverbook ? 'overbooked' : 'not_allowed';
}

// ------------------------------------------------------------------ the registration form

const LABELS = {
  firstName: { en: 'First name', ar: 'الاسم الأول', hi: 'पहला नाम' },
  lastName: { en: 'Last name', ar: 'اسم العائلة', hi: 'उपनाम' },
  email: { en: 'Email', ar: 'البريد الإلكتروني', hi: 'ईमेल' },
  phone: { en: 'Mobile number', ar: 'رقم الجوال', hi: 'मोबाइल नंबर' },
  company: { en: 'Company', ar: 'الشركة', hi: 'कंपनी' },
  attend: { en: 'How will you join?', ar: 'كيف ستحضر؟', hi: 'आप कैसे जुड़ेंगे?' },
  inPerson: { en: 'In person', ar: 'حضوريًا', hi: 'व्यक्तिगत रूप से' },
  online: { en: 'Online', ar: 'عبر الإنترنت', hi: 'ऑनलाइन' },
  submit: { en: 'Register', ar: 'سجّل الآن', hi: 'रजिस्टर करें' },
  waitlist: { en: 'Join the waitlist', ar: 'انضم إلى قائمة الانتظار', hi: 'प्रतीक्षा सूची में जुड़ें' },
} as const;

/**
 * The registration form as an M08 form definition, so the answers are checked by the same rules
 * (checkAnswers) and the consent boxes use the same country-pack words.
 */
export function registrationForm(event: { type: EventType; languages: ContactLanguage[]; defaultLanguage: ContactLanguage; consents: EventConsent[]; askPhone: boolean; askCompany: boolean; title: LocalText }, state: RegistrationState): FormDefinition {
  const fields: FormField[] = [
    { key: 'first_name', type: 'text', label: { ...LABELS.firstName }, required: true, maps: 'first_name', maxLength: 100 },
    { key: 'last_name', type: 'text', label: { ...LABELS.lastName }, required: false, maps: 'last_name', maxLength: 100 },
    { key: 'email', type: 'email', label: { ...LABELS.email }, required: true, maps: 'email' },
  ];
  if (event.askPhone) fields.push({ key: 'phone', type: 'phone', label: { ...LABELS.phone }, required: false, maps: 'phone' });
  if (event.askCompany) fields.push({ key: 'company', type: 'text', label: { ...LABELS.company }, required: false, maps: 'company_name', maxLength: 200 });
  if (event.type === 'hybrid') {
    fields.push({
      key: 'attend',
      type: 'select',
      label: { ...LABELS.attend },
      required: true,
      options: [
        { value: 'in_person', label: { ...LABELS.inPerson } },
        { value: 'online', label: { ...LABELS.online } },
      ],
    });
  }
  return {
    languages: event.languages,
    defaultLanguage: event.defaultLanguage,
    title: event.title,
    intro: {},
    submitLabel: state === 'waitlist' && event.type !== 'hybrid' ? { ...LABELS.waitlist } : { ...LABELS.submit },
    fields,
    consents: event.consents,
    thankYou: { kind: 'message', message: {} },
    spam: { minSeconds: EVENT_MIN_SECONDS, challenge: 'none', captcha: 'none' },
    doubleOptIn: false,
  };
}

// ------------------------------------------------------------------ tickets and links

export const QR_PREFIX = 'WHIN-T1:';
const CODE = /^[A-Za-z0-9_-]{22}$/;

/** The text inside the QR. */
export function qrPayload(code: string): string {
  return `${QR_PREFIX}${code}`;
}

/** A scanned or typed ticket: the QR text, or the code alone (spaces and dashes typed in groups are ignored). */
export function readTicket(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (text.toUpperCase().startsWith(QR_PREFIX)) text = text.slice(QR_PREFIX.length);
  return CODE.test(text) ? text : null;
}

/** The code shown under the QR (to type in when a camera cannot read it): groups of 4 or 6. */
export function codeGroups(code: string): string {
  return code.match(/.{1,6}/g)!.join(' ');
}

export function sign(secret: string, kind: string, tenantId: string, id: string): string {
  return createHmac('sha256', secret).update(`${kind}:${tenantId}:${id}`).digest('base64url').slice(0, 32);
}

/** The registrant's own link token (ticket page, calendar file, cancel). */
export function manageToken(secret: string, tenantId: string, registrationId: string): string {
  return `${uuidToB64(tenantId)}.${uuidToB64(registrationId)}.${sign(secret, 'event-manage', tenantId, registrationId)}`;
}

export function readManageToken(secret: string, token: unknown): { tenantId: string; registrationId: string } | null {
  if (typeof token !== 'string' || token.length > 120) return null;
  const [tenant, registration, signature, extra] = token.split('.');
  if (extra !== undefined || !tenant || !registration || !signature) return null;
  const tenantId = b64ToUuid(tenant);
  const registrationId = b64ToUuid(registration);
  if (!tenantId || !registrationId) return null;
  const expected = Buffer.from(sign(secret, 'event-manage', tenantId, registrationId));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { tenantId, registrationId };
}

// ------------------------------------------------------------------ calendar invites

export type InviteInput = {
  method: 'REQUEST' | 'CANCEL' | 'PUBLISH';
  uid: string;
  sequence: number;
  start: Date;
  end: Date;
  summary: string;
  description: string;
  location: string | null;
  url: string | null;
  timeZone: string;
  organizer: { email: string; name: string } | null;
  attendee: { email: string; name: string } | null;
  cancelled: boolean;
  now?: Date;
};

function cn(value: string): string {
  // A parameter value: quoted, without quotes, control characters or new lines.
  return `"${value.replace(/["\r\n\u0000-\u001f]/g, '').slice(0, 100)}"`;
}

/**
 * One event as an iCalendar file (RFC 5545) for an invite (RFC 5546 iTIP): UTC times (so every
 * calendar shows the right time whatever the zone; the event's zone is named for people reading
 * it, X-WHIN-TIMEZONE), a UID per registration that never changes, SEQUENCE that goes up with every
 * change, METHOD:REQUEST (new or changed), CANCEL (with STATUS:CANCELLED) or PUBLISH (download).
 */
export function inviteIcs(input: InviteInput): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WHINERP//WHIN-MKT events//EN', 'CALSCALE:GREGORIAN', `METHOD:${input.method}`, 'BEGIN:VEVENT', `UID:${input.uid}`, `DTSTAMP:${utcStamp(input.now ?? new Date())}`, `SEQUENCE:${Math.max(0, Math.trunc(input.sequence))}`];
  lines.push(`DTSTART:${utcStamp(input.start)}`, `DTEND:${utcStamp(input.end)}`, `SUMMARY:${escapeText(input.summary)}`);
  if (input.description) lines.push(`DESCRIPTION:${escapeText(input.description)}`);
  if (input.location) lines.push(`LOCATION:${escapeText(input.location)}`);
  if (input.url) lines.push(`URL:${input.url.replace(/[\r\n]/g, '')}`);
  lines.push(`X-WHIN-TIMEZONE:${escapeText(input.timeZone)}`);
  if (input.organizer) lines.push(`ORGANIZER;CN=${cn(input.organizer.name)}:mailto:${input.organizer.email}`);
  if (input.attendee && input.method !== 'PUBLISH') lines.push(`ATTENDEE;CN=${cn(input.attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=${input.cancelled ? 'DECLINED' : 'ACCEPTED'};RSVP=FALSE:mailto:${input.attendee.email}`);
  lines.push(`STATUS:${input.cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** The registration's invite UID: stable across changes and re-sends. */
export function inviteUid(registrationId: string, host: string): string {
  return `whin-event-${registrationId}@${host.replace(/[^A-Za-z0-9.-]/g, '') || 'whin-mkt.local'}`;
}

/** "Add to Google Calendar" and "Add to Outlook" links (no personal data in them). */
export function calendarLinks(input: { summary: string; description: string; location: string | null; start: Date; end: Date }): { google: string; outlook: string } {
  const google = new URL('https://calendar.google.com/calendar/render');
  google.searchParams.set('action', 'TEMPLATE');
  google.searchParams.set('text', input.summary);
  google.searchParams.set('dates', `${utcStamp(input.start)}/${utcStamp(input.end)}`);
  google.searchParams.set('details', input.description.slice(0, 1000));
  if (input.location) google.searchParams.set('location', input.location);
  const outlook = new URL('https://outlook.office.com/calendar/0/deeplink/compose');
  outlook.searchParams.set('path', '/calendar/action/compose');
  outlook.searchParams.set('rru', 'addevent');
  outlook.searchParams.set('subject', input.summary);
  outlook.searchParams.set('startdt', input.start.toISOString());
  outlook.searchParams.set('enddt', input.end.toISOString());
  outlook.searchParams.set('body', input.description.slice(0, 1000));
  if (input.location) outlook.searchParams.set('location', input.location);
  return { google: google.toString(), outlook: outlook.toString() };
}

/** The text in a language: that language, else the default, else any. */
export function textOf(text: LocalText | undefined, language: ContactLanguage, fallback: ContactLanguage): string {
  return text?.[language] || text?.[fallback] || Object.values(text ?? {}).find(Boolean) || '';
}

/** A display name from the form's names. */
export function displayNameOf(person: { firstName: string | null; lastName: string | null; name?: string | null }): string {
  return ([person.firstName, person.lastName].filter(Boolean).join(' ') || person.name || '').slice(0, 200) || '—';
}

/** What the check-in device keeps of a guest (WD-192): first name and the last name's initial. */
export function shortName(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 40);
  return `${parts[0]!.slice(0, 40)} ${[...parts[parts.length - 1]!][0]}.`;
}
