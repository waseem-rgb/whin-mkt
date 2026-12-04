// M14-01, M14-03: the event rules without a database: input checks, the registration state and
// where a registration goes, waitlist promotion, walk-ins, tickets and links, calendar invites.
import { describe, expect, it } from 'vitest';
import { checkAnswers } from '../leads/form-rules.js';
import {
  calendarLinks,
  codeGroups,
  inviteIcs,
  inviteUid,
  manageToken,
  modeFor,
  placeFor,
  promotable,
  publishProblems,
  qrPayload,
  readEventInput,
  readJoinUrl,
  readManageToken,
  readTicket,
  registrationForm,
  registrationState,
  shortName,
  takesSeat,
  ticketCode,
  ticketHash,
  walkInAllowed,
  wallClock,
} from './event-rules.js';

const SECRET = 'x'.repeat(40);
const TENANT = 'a1e00000-0000-4000-8000-000000000002';
const REG = 'e7e00000-0000-4000-8000-160000000001';
const BRAND = 'b0000000-0000-4000-8000-000000000001';

describe('event input (M14-01)', () => {
  const base = { brandId: BRAND, name: 'Diwali evening', type: 'in_person', startsLocal: '2026-12-18T18:30', endsLocal: '2026-12-18T21:00', venueAddress: '14 Hill Road' };

  it('reads wall-clock times in the event zone (default: the company zone)', () => {
    const { input, problems } = readEventInput(base, 'Asia/Kolkata');
    expect(problems).toEqual([]);
    expect(input.startsAt.toISOString()).toBe('2026-12-18T13:00:00.000Z');
    expect(input.timeZone).toBe('Asia/Kolkata');
    const dubai = readEventInput({ ...base, timeZone: 'Asia/Dubai' }, 'Asia/Kolkata').input;
    expect(dubai.startsAt.toISOString()).toBe('2026-12-18T14:30:00.000Z');
    expect(wallClock(dubai.startsAt, 'Asia/Dubai')).toBe('2026-12-18T18:30');
    // Defaults: waitlist on, email consent, phone asked.
    expect(input).toMatchObject({ waitlist: true, consents: ['email'], askPhone: true, capacity: null, languages: ['en'] });
  });

  it('refuses what cannot be right', () => {
    const { problems } = readEventInput(
      { ...base, endsLocal: '2026-12-18T18:00', capacity: 0, joinUrl: 'http://meet.example/x', timeZone: 'Mars/Base', consents: ['sms', 'fax'], askPhone: false, registrationClosesLocal: '2026-12-19T10:00' },
      'Asia/Kolkata',
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        { field: 'endsLocal', code: 'event_ends_before_start' },
        { field: 'capacity', code: 'event_capacity_invalid' },
        { field: 'joinUrl', code: 'event_join_url_invalid' },
        { field: 'timeZone', code: 'invalid_choice' },
        { field: 'consents', code: 'invalid_choice' },
        { field: 'consents', code: 'form_consent_needs_phone' },
        { field: 'registrationClosesLocal', code: 'event_window_invalid' },
      ]),
    );
    expect(readEventInput({ name: '' }, 'UTC').problems.map((problem) => problem.field)).toEqual(expect.arrayContaining(['brandId', 'name', 'startsLocal', 'endsLocal']));
    // M08 phone consent rule: WhatsApp or SMS consent needs the phone field.
    expect(readEventInput({ ...base, consents: ['whatsapp'], askPhone: false }, 'UTC').problems).toContainEqual({ field: 'consents', code: 'form_consent_needs_phone' });
  });

  it('join links are https only, without a login in them', () => {
    expect(readJoinUrl('https://meet.example/abc')).toBe('https://meet.example/abc');
    expect(readJoinUrl('javascript:alert(1)')).toBeNull();
    expect(readJoinUrl('https://user:pw@meet.example/abc')).toBeNull();
  });

  it('publishing needs a title, a venue for in-person / hybrid and a join link for online / hybrid', () => {
    expect(publishProblems({ type: 'hybrid', title: {}, defaultLanguage: 'en', venueAddress: null, joinUrl: null }).map((p) => p.code)).toEqual(['field_required', 'event_venue_required', 'event_join_url_required']);
    expect(publishProblems({ type: 'online', title: { en: 'Webinar' }, defaultLanguage: 'en', venueAddress: null, joinUrl: 'https://meet.example/x' })).toEqual([]);
  });
});

describe('registration state, places and the waitlist (M14-01)', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  const event = { status: 'published' as const, type: 'in_person' as const, capacity: 2, waitlist: true, startsAt: new Date('2026-12-18T13:00:00Z'), endsAt: new Date('2026-12-18T16:00:00Z'), registrationOpensAt: null, registrationClosesAt: null };

  it('open, waitlist, full, not open yet, closed, draft, cancelled', () => {
    expect(registrationState(event, 1, now)).toBe('open');
    expect(registrationState(event, 2, now)).toBe('waitlist');
    expect(registrationState({ ...event, waitlist: false }, 2, now)).toBe('full');
    expect(registrationState({ ...event, registrationOpensAt: new Date('2026-12-11T00:00:00Z') }, 0, now)).toBe('not_open_yet');
    expect(registrationState({ ...event, registrationClosesAt: new Date('2026-12-09T00:00:00Z') }, 0, now)).toBe('closed');
    // Without its own closing time, registration closes when the event ends (webinar late joiners).
    expect(registrationState(event, 0, new Date('2026-12-18T15:00:00Z'))).toBe('open');
    expect(registrationState(event, 0, new Date('2026-12-18T16:00:00Z'))).toBe('closed');
    expect(registrationState({ ...event, status: 'draft' }, 0, now)).toBe('draft');
    expect(registrationState({ ...event, status: 'cancelled' }, 0, now)).toBe('cancelled');
    // Hybrid: the online half never fills up.
    expect(registrationState({ ...event, type: 'hybrid', waitlist: false }, 2, now)).toBe('open');
  });

  it('a seat is an in-person place, or any place of an online event', () => {
    expect(takesSeat('in_person', 'in_person')).toBe(true);
    expect(takesSeat('hybrid', 'online')).toBe(false);
    expect(takesSeat('online', 'online')).toBe(true);
    expect(modeFor('hybrid', 'online')).toBe('online');
    expect(modeFor('hybrid', undefined)).toBeNull();
    expect(modeFor('in_person', 'online')).toBe('in_person');
  });

  it('where a registration goes', () => {
    expect(placeFor(event, 'in_person', 1)).toBe('confirmed');
    expect(placeFor(event, 'in_person', 2)).toBe('waitlisted');
    expect(placeFor({ ...event, waitlist: false }, 'in_person', 2)).toBe('full');
    expect(placeFor({ ...event, type: 'hybrid' }, 'online', 2)).toBe('confirmed');
    expect(placeFor({ ...event, capacity: null }, 'in_person', 999)).toBe('confirmed');
  });

  it('how many move up from the waitlist', () => {
    expect(promotable(2, 1, 3)).toBe(1);
    expect(promotable(2, 2, 3)).toBe(0);
    expect(promotable(null, 50, 3)).toBe(3);
    expect(promotable(10, 2, 0)).toBe(0);
    // Overbooked (walk-ins above capacity): nobody moves up.
    expect(promotable(2, 3, 1)).toBe(0);
  });

  it('walk-ins: while places last; above capacity only when a manager overbooks', () => {
    expect(walkInAllowed(2, 1, false, false)).toBe('ok');
    expect(walkInAllowed(2, 2, false, true)).toBe('full');
    expect(walkInAllowed(2, 2, true, false)).toBe('not_allowed');
    expect(walkInAllowed(2, 2, true, true)).toBe('overbooked');
    expect(walkInAllowed(null, 500, false, false)).toBe('ok');
  });
});

describe('the registration form uses the M08 form rules', () => {
  const form = registrationForm({ type: 'hybrid', languages: ['en', 'ar'], defaultLanguage: 'en', consents: ['email', 'whatsapp'], askPhone: true, askCompany: false, title: { en: 'Day' } }, 'open');

  it('names, email (required), phone, mode for hybrid; consent boxes as asked', () => {
    expect(form.fields.map((field) => [field.key, field.required])).toEqual([
      ['first_name', true],
      ['last_name', false],
      ['email', true],
      ['phone', false],
      ['attend', true],
    ]);
    expect(form.consents).toEqual(['email', 'whatsapp']);
    expect(form.fields[0]!.label.ar).toBe('الاسم الأول');
  });

  it('answers are checked as on any form (email normalised, phone read in the company country)', () => {
    const checked = checkAnswers(form, { first_name: 'Asha', email: ' Asha@Example.TEST ', phone: '98200 12345', attend: 'online' }, 'IN');
    expect(checked.problems).toEqual([]);
    expect(checked.person).toMatchObject({ firstName: 'Asha', email: 'asha@example.test', phone: '+919820012345' });
    expect(checkAnswers(form, { first_name: 'A', email: 'nope', attend: 'moon' }, 'IN').problems.map((p) => p.code)).toEqual(['invalid_email', 'invalid_choice']);
  });

  it('a full in-person event says "Join the waitlist"', () => {
    expect(registrationForm({ type: 'in_person', languages: ['en'], defaultLanguage: 'en', consents: [], askPhone: false, askCompany: true, title: {} }, 'waitlist').submitLabel.en).toBe('Join the waitlist');
  });
});

describe('tickets and the registrant link (M14-03)', () => {
  it('the ticket code is signed, stable, 22 characters; only its hash is stored', () => {
    const code = ticketCode(SECRET, TENANT, REG, 1);
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(ticketCode(SECRET, TENANT, REG, 1)).toBe(code);
    expect(ticketCode(SECRET, TENANT, REG, 2)).not.toBe(code);
    expect(ticketCode('y'.repeat(40), TENANT, REG, 1)).not.toBe(code);
    expect(ticketHash(code)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the QR holds only the code (no name, email or ids)', () => {
    const code = ticketCode(SECRET, TENANT, REG, 1);
    const payload = qrPayload(code);
    expect(payload).toBe(`WHIN-T1:${code}`);
    expect(payload).not.toContain(REG);
    expect(readTicket(payload)).toBe(code);
    expect(readTicket(code)).toBe(code);
    expect(readTicket('WHIN-T1:short')).toBeNull();
    expect(codeGroups(code).split(' ')).toHaveLength(4);
  });

  it('the manage link is signed; a changed one is refused', () => {
    const token = manageToken(SECRET, TENANT, REG);
    expect(readManageToken(SECRET, token)).toEqual({ tenantId: TENANT, registrationId: REG });
    expect(readManageToken('y'.repeat(40), token)).toBeNull();
    expect(readManageToken(SECRET, `${token.slice(0, -1)}A`)).toBeNull();
    expect(readManageToken(SECRET, 'a.b')).toBeNull();
  });

  it('a short name for check-in devices', () => {
    expect(shortName('Asha Rani Kapoor')).toBe('Asha K.');
    expect(shortName('ليلى الحسن')).toBe('ليلى ا.');
    expect(shortName('Madonna')).toBe('Madonna');
  });
});

describe('calendar invites (RFC 5545 / 5546)', () => {
  const base = {
    uid: inviteUid(REG, 'localhost'),
    sequence: 0,
    start: new Date('2026-12-18T13:00:00Z'),
    end: new Date('2026-12-18T15:30:00Z'),
    summary: 'Diwali evening, Bandra; with sweets',
    description: 'Lotus Home\nhttps://app.example/e/ticket/x',
    location: '14 Hill Road, Mumbai',
    url: 'https://app.example/e/ticket/x',
    timeZone: 'Asia/Kolkata',
    organizer: { email: 'events@mail.lotus-home.example', name: 'Lotus Home' },
    attendee: { email: 'asha@example.test', name: 'Asha "A" K' },
    cancelled: false,
    now: new Date('2026-12-04T10:00:00Z'),
  };

  it('REQUEST: UTC times, stable UID, sequence, organizer and attendee, CRLF and escaping', () => {
    const ics = inviteIcs({ ...base, method: 'REQUEST' });
    const unfolded = ics.replace(/\r\n /g, '');
    expect(ics).toContain('METHOD:REQUEST\r\n');
    expect(ics).toContain(`UID:whin-event-${REG}@localhost\r\n`);
    expect(ics).toContain('DTSTART:20261218T130000Z\r\nDTEND:20261218T153000Z\r\n');
    expect(ics).toContain('SUMMARY:Diwali evening\\, Bandra\\; with sweets');
    expect(ics).toContain('SEQUENCE:0');
    expect(ics).toContain('ORGANIZER;CN="Lotus Home":mailto:events@mail.lotus-home.example');
    expect(unfolded).toContain('ATTENDEE;CN="Asha A K";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:asha@example.test');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
  });

  it('CANCEL keeps the UID and raises nothing by itself; PUBLISH (download) has no attendee', () => {
    const cancel = inviteIcs({ ...base, method: 'CANCEL', sequence: 2, cancelled: true });
    expect(cancel).toContain('METHOD:CANCEL');
    expect(cancel).toContain('STATUS:CANCELLED');
    expect(cancel).toContain('SEQUENCE:2');
    expect(cancel).toContain(`UID:whin-event-${REG}@localhost`);
    const download = inviteIcs({ ...base, method: 'PUBLISH' });
    expect(download).not.toContain('ATTENDEE');
  });

  it('Google and Outlook links carry the times in UTC', () => {
    const links = calendarLinks({ summary: 'Diwali', description: 'x', location: 'Mumbai', start: base.start, end: base.end });
    expect(new URL(links.google).searchParams.get('dates')).toBe('20261218T130000Z/20261218T153000Z');
    expect(new URL(links.outlook).searchParams.get('startdt')).toBe('2026-12-18T13:00:00.000Z');
  });
});
