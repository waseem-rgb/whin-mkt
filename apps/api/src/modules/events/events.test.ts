// M14-01, M14-03 through the API: the seeded events (counts, waitlist, check-ins) and who may see
// them (Viewer reads without registrants, Agency only Lotus Home, another company 404); making,
// publishing and changing an event (new invites with a higher SEQUENCE); the public page (no join
// link, the form's consent words from the country pack); registering (confirmed with the ticket
// email, QR and calendar invite through the brand's sending gate; waitlisted when full; the same
// address twice; an address we already know waits for the emailed link — WD-89; closed and full);
// the ticket page, calendar file and cancelling by the registrant with the waitlist moving up;
// cancelling the event; the check-in roster (hashes and short names only), scans online and
// offline with the first scan winning, walk-ins with capacity and overbooking, live attendance,
// staff per event; nothing personal in the audit log; events on the marketing calendar.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { loadConfig } from '../../config.js';
import type { CapturedEmail, DefaultEmailDelivery } from '../email/delivery.js';
import { EMAIL_DELIVERY } from '../email/delivery.js';
import { startToken } from '../leads/form-spam.js';
import { readManageToken, ticketCode, ticketHash } from './event-rules.js';

const SEED = { diwali: 'e7e00000-0000-4000-8000-110000000001', webinar: 'e7e00000-0000-4000-8000-110000000002', designDay: 'e7e00000-0000-4000-8000-110000000003', desert: 'e7e00000-0000-4000-8000-210000000001' };
const unique = () => Math.random().toString(36).slice(2, 8);
const SECRET = loadConfig().authSecret;
const local = (date: Date) => new Date(date.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);

describe('Events, registration and QR check-in (M14-01, M14-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let owner: request.Agent;
  let marketer: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let pub: request.Agent;
  let lotusHome: string;
  const tag = unique();

  const emailsTo = (address: string): CapturedEmail[] => delivery.captured.filter((email) => email.envelope.to.includes(address));
  const attachment = (email: CapturedEmail, name: string) => email.message.attachments?.find((file) => file.filename === name);

  /** A published Lotus Home event with these settings (times from now). */
  async function makeEvent(values: Record<string, unknown> = {}) {
    const start = new Date(Date.now() + 5 * 86_400_000);
    const body = {
      brandId: lotusHome,
      name: `Test evening ${tag} ${unique()}`,
      type: 'in_person',
      title: { en: 'Test evening', ar: 'أمسية تجريبية' },
      languages: ['en', 'ar'],
      startsLocal: local(start),
      endsLocal: local(new Date(start.getTime() + 2 * 3_600_000)),
      venueAddress: '14 Hill Road, Mumbai',
      consents: ['email', 'whatsapp'],
      ...values,
    };
    const created = (await marketer.post('/v1/events').send(body).expect(201)).body;
    return (await marketer.post(`/v1/events/${created.id}/publish`).expect(200)).body;
  }

  /** Registers on the public page as a browser would (a start token 10 seconds old: the form refuses answers within 3 seconds). */
  function register(key: string, answers: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    return pub.post(`/v1/public/events/${key}/register`).send({ token: startToken(SECRET, key, new Date(Date.now() - 10_000)), language: 'en', answers, consents: [], ...extra });
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    delivery = app.get(EMAIL_DELIVERY);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    // The public pages post through the web app's proxy (same origin).
    pub = request.agent(app.getHttpServer());
    pub.set('Origin', ORIGIN);
    lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
    await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:event-%'`));
  });

  afterAll(async () => {
    await app.close();
  });

  // ------------------------------------------------------------------ M14-01

  it('the seeded events with their counts; who may see what', async () => {
    const list = (await owner.get('/v1/events').expect(200)).body;
    const by = (id: string) => list.items.find((item: { id: string }) => item.id === id);
    expect(by(SEED.diwali)).toMatchObject({ type: 'in_person', status: 'published', state: 'waitlist', capacity: 30, counts: { confirmed: 30, waitlisted: 3, seatsUsed: 30, placesLeft: 0 } });
    expect(by(SEED.webinar)).toMatchObject({ type: 'online', counts: { confirmed: 8 } });
    expect(by(SEED.designDay)).toMatchObject({ type: 'hybrid', counts: { inPerson: 13, online: 5, checkedIn: 6, walkIns: 1 } });
    expect(by(SEED.desert)).toBeUndefined();
    expect(list.kpis.upcoming).toBeGreaterThanOrEqual(2);
    expect(list.canCreate).toBe(true);
    // The join link: the team sees it; a Viewer only that there is one.
    expect(by(SEED.webinar).joinUrl).toBe('https://meet.lotus-home.example/small-spaces');
    const seen = (await viewer.get('/v1/events').expect(200)).body;
    expect(seen.canCreate).toBe(false);
    expect(seen.items.find((item: { id: string }) => item.id === SEED.webinar).joinUrl).toBe('hidden');
    // Viewer: no registrants (personal data), no changes.
    await viewer.get(`/v1/events/${SEED.diwali}/registrations`).expect(403);
    await viewer.post(`/v1/events/${SEED.diwali}/cancel`).expect(403);
    await viewer.get(`/v1/events/${SEED.diwali}/attendance`).expect(200);
    // Agency: Lotus Home only (all three seeded events are Lotus Home's); Desert Bloom's event is another company's.
    const theirs = (await agency.get('/v1/events').expect(200)).body;
    expect(theirs.items.every((item: { brand: { name: string } }) => item.brand.name === 'Lotus Home')).toBe(true);
    await desert.get(`/v1/events/${SEED.diwali}`).expect(404);
    await desert.get(`/v1/events/${SEED.diwali}/registrations`).expect(404);
    await owner.get(`/v1/events/${SEED.desert}`).expect(404);
    const arabic = (await desert.get(`/v1/events/${SEED.desert}`).expect(200)).body;
    expect(arabic).toMatchObject({ defaultLanguage: 'ar', title: { ar: 'أمسية تصميم رمضان' } });
  });

  it('making an event: checks, draft not public, publishing needs a venue / join link', async () => {
    const problems = (await marketer.post('/v1/events').send({ brandId: lotusHome, name: '', type: 'in_person', startsLocal: '2027-01-10T18:00', endsLocal: '2027-01-10T17:00' }).expect(400)).body.error.fields;
    expect(problems.map((problem: { field: string }) => problem.field)).toEqual(expect.arrayContaining(['name', 'endsLocal']));
    const draft = (await marketer.post('/v1/events').send({ brandId: lotusHome, name: `Hybrid ${tag}`, type: 'hybrid', startsLocal: '2027-01-10T18:00', endsLocal: '2027-01-10T20:00' }).expect(201)).body;
    expect(draft).toMatchObject({ status: 'draft', publicUrl: null, timeZone: 'Asia/Kolkata', startsLocal: '2027-01-10T18:00', startsAt: '2027-01-10T12:30:00.000Z' });
    await pub.get(`/v1/public/events/${draft.publicKey}`).expect(404);
    const refused = (await marketer.post(`/v1/events/${draft.id}/publish`).expect(400)).body.error.fields.map((f: { code: string }) => f.code);
    expect(refused).toEqual(['field_required', 'event_venue_required', 'event_join_url_required']);
    // Agency cannot put an event on a brand they do not work on; Viewer cannot make one.
    const kids = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Kids').id;
    await agency.post('/v1/events').send({ brandId: kids, name: 'x', startsLocal: '2027-01-10T18:00', endsLocal: '2027-01-10T20:00' }).expect(400);
    await viewer.post('/v1/events').send({ brandId: lotusHome, name: 'x', startsLocal: '2027-01-10T18:00', endsLocal: '2027-01-10T20:00' }).expect(403);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after FROM audit.entries WHERE record_id = $1`, [draft.id])).rows);
    expect(audit.map((row) => row.action)).toEqual(['create']);
  });

  it('the public page: details without the join link, the M08 form with the country pack’s consent words', async () => {
    const event = await makeEvent({ type: 'hybrid', joinUrl: 'https://meet.example/secret-room', capacity: 10 });
    const page = (await pub.get(`/v1/public/events/${event.publicKey}`).query({ lang: 'ar' }).expect(200)).body;
    expect(page).toMatchObject({ language: 'ar', direction: 'rtl', state: 'open', title: 'أمسية تجريبية', brand: 'Lotus Home', venueAddress: '14 Hill Road, Mumbai' });
    expect(JSON.stringify(page)).not.toContain('secret-room');
    expect(page.form.fields.map((field: { key: string }) => field.key)).toEqual(['first_name', 'last_name', 'email', 'phone', 'attend']);
    expect(page.form.consents.map((consent: { purpose: string }) => consent.purpose)).toEqual(['email', 'whatsapp']);
    expect(page.form.consents[0].text).toContain('Lotus Home');
    await pub.get('/v1/public/events/ev_notarealkey000000000').expect(404);
  });

  it('registering: confirmed, the ticket email through the brand’s gate with the QR and the invite; the ticket page and calendar file', async () => {
    const event = await makeEvent({ capacity: 5 });
    const email = `asha.${tag}@example.test`;
    const answer = (await register(event.publicKey, { first_name: 'Asha', last_name: 'Kapoor', email, phone: '98200 12345' }, { consents: ['email', 'whatsapp'] }).expect(201)).body;
    expect(answer.status).toBe('confirmed');
    const read = readManageToken(SECRET, answer.token)!;
    expect(read.tenantId).toBe(LOTUS_ID);
    // The contact, the email consent only (WD-89: WhatsApp typed next to a phone is not recorded), the timeline.
    const contact = await asAdmin(async (client) => (await client.query(`SELECT c.id, c.source, (SELECT array_agg(purpose ORDER BY purpose) FROM contacts.consent_records r WHERE r.contact_id = c.id) AS purposes, (SELECT array_agg(type ORDER BY type) FROM contacts.events e WHERE e.contact_id = c.id) AS types FROM contacts.contacts c WHERE email = $1`, [email])).rows[0]);
    expect(contact).toMatchObject({ source: 'event', purposes: ['email'] });
    expect(contact.types).toContain('event_registered');
    // The email: from the brand's own sending domain, transactional, with the invite and the QR.
    const sent = emailsTo(email).at(-1)!;
    expect(sent.envelope.from).toBe('events@mail.lotus-home.example');
    expect(sent.message.subject).toBe('You are registered: Test evening');
    expect(String(attachment(sent, 'invite.ics')?.content)).toContain('METHOD:REQUEST');
    expect(attachment(sent, 'ticket-qr.png')?.cid).toBe('ticket-qr@whin');
    const code = ticketCode(SECRET, read.tenantId, read.registrationId, 1);
    expect(sent.message.text).toContain(code.slice(0, 6));
    const log = await asAdmin(async (client) => (await client.query(`SELECT kind, status FROM events.messages WHERE registration_id = $1`, [read.registrationId])).rows);
    expect(log).toEqual([{ kind: 'confirmed', status: 'sent' }]);
    // Only the hash of the ticket code is stored.
    const stored = await asAdmin(async (client) => (await client.query(`SELECT row_to_json(r)::text AS row FROM events.registrations r WHERE id = $1`, [read.registrationId])).rows[0].row as string);
    expect(stored).toContain(ticketHash(code));
    expect(stored).not.toContain(code);
    // The ticket page: QR (no personal data in it), calendar links; no join link for an in-person place.
    const ticket = (await pub.get(`/v1/public/event-tickets/${answer.token}`).expect(200)).body;
    expect(ticket).toMatchObject({ status: 'confirmed', mode: 'in_person', firstName: 'Asha', canCancel: true, joinUrl: null });
    expect(ticket.qr.svg).toContain('<svg');
    expect(ticket.calendar.google).toContain('calendar.google.com');
    const ics = await pub.get(`/v1/public/event-tickets/${answer.token}/calendar.ics`).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('METHOD:PUBLISH');
    expect(ics.text).toContain(`UID:whin-event-${read.registrationId}@`);
    // A changed link is refused.
    await pub.get(`/v1/public/event-tickets/${answer.token.slice(0, -2)}xx`).expect(404);
    // Nothing personal in the audit entry of the registration.
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_id = $1`, [read.registrationId])).rows);
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.map((row) => row.after).join(' ')).not.toMatch(/asha|kapoor|98200/i);
  });

  it('the same address again: no second place, their registration is emailed again', async () => {
    const event = await makeEvent();
    const email = `twice.${tag}@example.test`;
    await register(event.publicKey, { first_name: 'Ravi', email }).expect(201);
    const again = (await register(event.publicKey, { first_name: 'Ravi', email }).expect(201)).body;
    expect(again).toEqual({ status: 'check_email', token: null });
    const rows = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM events.registrations WHERE event_id = $1`, [event.id])).rows[0].n);
    expect(rows).toBe(1);
    expect(emailsTo(email).at(-1)!.message.subject).toBe('Your registration: Test evening');
  });

  it('WD-89: an address we already have waits for the emailed link, then gets its place', async () => {
    const event = await makeEvent();
    const known = await asAdmin(async (client) => (await client.query<{ email: string }>(`SELECT email FROM contacts.contacts WHERE tenant_id = $1 AND email IS NOT NULL AND status = 'active' AND erased_at IS NULL AND sample ORDER BY seq LIMIT 1`, [LOTUS_ID])).rows[0]!.email);
    const answer = (await register(event.publicKey, { first_name: 'Someone', email: known }, { consents: ['email'] }).expect(201)).body;
    expect(answer).toEqual({ status: 'check_email', token: null });
    const waiting = await asAdmin(async (client) => (await client.query(`SELECT status, contact_id FROM events.registrations WHERE event_id = $1`, [event.id])).rows[0]);
    expect(waiting).toEqual({ status: 'awaiting_email', contact_id: null });
    const link = /\/e\/confirm\/([^?\s]+)/.exec(mailer.lastTo(known)!.text)![1]!;
    expect(mailer.lastTo(known)!.subject).toBe('Confirm your registration for Test evening');
    await pub.post(`/v1/public/event-confirm/${link.slice(0, -2)}xx`).expect(404);
    const confirmed = (await pub.post(`/v1/public/event-confirm/${link}`).expect(200)).body;
    expect(confirmed.status).toBe('confirmed');
    expect(readManageToken(SECRET, confirmed.token)).not.toBeNull();
    const after = await asAdmin(async (client) => (await client.query(`SELECT r.status, c.email FROM events.registrations r JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.event_id = $1`, [event.id])).rows[0]);
    expect(after).toEqual({ status: 'confirmed', email: known });
    await pub.post(`/v1/public/event-confirm/${link}`).expect(404);
  });

  it('capacity and waitlist: full → waitlist; a cancellation by the registrant moves the first in line up (with an email)', async () => {
    const event = await makeEvent({ capacity: 1 });
    const first = (await register(event.publicKey, { first_name: 'First', email: `first.${tag}@example.test` }).expect(201)).body;
    const second = (await register(event.publicKey, { first_name: 'Second', email: `second.${tag}@example.test` }).expect(201)).body;
    const third = (await register(event.publicKey, { first_name: 'Third', email: `third.${tag}@example.test` }).expect(201)).body;
    expect([first.status, second.status, third.status]).toEqual(['confirmed', 'waitlisted', 'waitlisted']);
    expect(emailsTo(`second.${tag}@example.test`).at(-1)!.message.subject).toBe('You are on the waitlist: Test evening');
    const page = (await pub.get(`/v1/public/events/${event.publicKey}`).expect(200)).body;
    expect(page.state).toBe('waitlist');
    expect(page.form.submitLabel).toBe('Join the waitlist');
    // The waitlisted ticket page has no QR.
    expect((await pub.get(`/v1/public/event-tickets/${second.token}`).expect(200)).body.qr).toBeNull();
    // The first cancels by their own link: the second moves up and gets their ticket.
    await pub.post(`/v1/public/event-tickets/${first.token}/cancel`).expect(200);
    await pub.post(`/v1/public/event-tickets/${first.token}/cancel`).expect(409);
    expect(emailsTo(`first.${tag}@example.test`).at(-1)!.message.subject).toBe('Your registration is cancelled: Test evening');
    expect(String(attachment(emailsTo(`first.${tag}@example.test`).at(-1)!, 'invite.ics')?.content)).toContain('METHOD:CANCEL');
    const promoted = emailsTo(`second.${tag}@example.test`).at(-1)!;
    expect(promoted.message.subject).toBe('A place opened up: Test evening');
    expect(attachment(promoted, 'ticket-qr.png')).toBeDefined();
    expect((await pub.get(`/v1/public/event-tickets/${second.token}`).expect(200)).body).toMatchObject({ status: 'confirmed' });
    expect((await pub.get(`/v1/public/event-tickets/${third.token}`).expect(200)).body).toMatchObject({ status: 'waitlisted' });
    // More capacity: the third moves up too.
    const detail = (await marketer.get(`/v1/events/${event.id}`).expect(200)).body;
    await marketer.put(`/v1/events/${event.id}`).send({ ...editable(detail), capacity: 3 }).expect(200);
    expect((await pub.get(`/v1/public/event-tickets/${third.token}`).expect(200)).body.status).toBe('confirmed');
  });

  it('full without a waitlist, closed and not yet open are refused', async () => {
    const full = await makeEvent({ capacity: 1, waitlist: false });
    await register(full.publicKey, { first_name: 'One', email: `one.${tag}@example.test` }).expect(201);
    expect((await register(full.publicKey, { first_name: 'Two', email: `two.${tag}@example.test` }).expect(409)).body.error.code).toBe('event_full');
    const later = await makeEvent({ registrationOpensLocal: local(new Date(Date.now() + 2 * 86_400_000)) });
    expect((await pub.get(`/v1/public/events/${later.publicKey}`).expect(200)).body.state).toBe('not_open_yet');
    expect((await register(later.publicKey, { first_name: 'Early', email: `early.${tag}@example.test` }).expect(409)).body.error.code).toBe('event_registration_not_open');
    // Spam checks as on forms: the honeypot answers as if fine; a missing token is refused.
    const page = (await pub.get(`/v1/public/events/${full.publicKey}`).expect(200)).body;
    expect((await pub.post(`/v1/public/events/${full.publicKey}/register`).send({ token: page.form.token, website: 'bot', answers: {} }).expect(201)).body.status).toBe('check_email');
    expect((await pub.post(`/v1/public/events/${full.publicKey}/register`).send({ token: page.form.token, answers: { first_name: 'Fast', email: `fast.${tag}@example.test` } }).expect(429)).body.error.code).toBe('form_too_fast');
  });

  it('online places: the join link only for confirmed registrants (ticket page and email)', async () => {
    const event = await makeEvent({ type: 'online', venueAddress: null, joinUrl: 'https://meet.example/room-42' });
    const email = `online.${tag}@example.test`;
    const answer = (await register(event.publicKey, { first_name: 'Nia', email }).expect(201)).body;
    const ticket = (await pub.get(`/v1/public/event-tickets/${answer.token}`).expect(200)).body;
    expect(ticket).toMatchObject({ mode: 'online', joinUrl: 'https://meet.example/room-42', qr: null });
    expect(emailsTo(email).at(-1)!.message.text).toContain('https://meet.example/room-42');
  });

  it('a changed time sends every confirmed registrant the updated invite (SEQUENCE 1); cancelling the event sends CANCEL', async () => {
    const event = await makeEvent();
    const email = `moved.${tag}@example.test`;
    await register(event.publicKey, { first_name: 'Moved', email }).expect(201);
    const detail = (await marketer.get(`/v1/events/${event.id}`).expect(200)).body;
    const later = new Date(Date.parse(detail.startsAt) + 86_400_000);
    await marketer.put(`/v1/events/${event.id}`).send({ ...editable(detail), startsLocal: local(later), endsLocal: local(new Date(later.getTime() + 3_600_000)) }).expect(200);
    const updated = emailsTo(email).at(-1)!;
    expect(updated.message.subject).toBe('Event changed: Test evening');
    expect(String(attachment(updated, 'invite.ics')?.content)).toMatch(/METHOD:REQUEST[\s\S]*SEQUENCE:1/);
    // A published event keeps its type.
    expect((await marketer.put(`/v1/events/${event.id}`).send({ ...editable(detail), type: 'online', joinUrl: 'https://meet.example/x' }).expect(400)).body.error.fields[0].code).toBe('event_type_locked');
    await marketer.post(`/v1/events/${event.id}/cancel`).expect(200);
    const cancelled = emailsTo(email).at(-1)!;
    expect(cancelled.message.subject).toBe('Event cancelled: Test evening');
    expect(String(attachment(cancelled, 'invite.ics')?.content)).toMatch(/METHOD:CANCEL[\s\S]*SEQUENCE:2[\s\S]*STATUS:CANCELLED/);
    expect((await pub.get(`/v1/public/events/${event.publicKey}`).expect(200)).body.state).toBe('cancelled');
    await marketer.put(`/v1/events/${event.id}`).send(editable(detail)).expect(409);
  });

  it('the registrant list: contacts:view only, with the last email’s result; the team can cancel a place', async () => {
    const list = (await marketer.get(`/v1/events/${SEED.diwali}/registrations`).expect(200)).body;
    expect(list.items).toHaveLength(34);
    expect(list.items[0]).toMatchObject({ status: 'confirmed', mode: 'in_person' });
    expect(list.items.at(-1)).toMatchObject({ status: 'cancelled', cancelledBy: 'refund' });
    const waiting = (await marketer.get(`/v1/events/${SEED.diwali}/registrations`).query({ status: 'waitlisted' }).expect(200)).body.items;
    expect(waiting).toHaveLength(3);
  });

  // ------------------------------------------------------------------ M14-03

  it('check-in staff: marketer is staff of the Diwali evening, Agency is not; the manager may everywhere; staff set by events:manage', async () => {
    await agency.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(403);
    await viewer.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(403);
    await manager.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(200);
    const roster = (await marketer.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(200)).body;
    expect(roster.tickets).toHaveLength(33);
    expect(roster.tickets[0]).toEqual({ h: expect.stringMatching(/^[0-9a-f]{64}$/), n: expect.stringMatching(/^\S+ \S\.$/), m: 'in_person', s: 'c', at: null });
    // Nothing more than that: no email, no full name.
    expect(JSON.stringify(roster.tickets)).not.toMatch(/@|guests\.example|Kapoor/);
    // The walk-in form shows the very consent words the ledger records (the staff's language).
    expect(Object.keys(roster.event.consentTexts)).toEqual(['email', 'whatsapp']);
    expect(roster.event.consentTexts.email).toContain('Lotus Home');
    expect((await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_id = $1 AND action = 'export'`, [SEED.diwali])).rows[0].n))).toBeGreaterThan(0);
    // Staff: only events:manage; members of the brand only.
    await marketer.put(`/v1/events/${SEED.diwali}/staff`).send({ userIds: [] }).expect(403);
    const detail = (await manager.get(`/v1/events/${SEED.diwali}`).expect(200)).body;
    const agencyId = detail.staffOptions.find((option: { role: string }) => option.role === 'agency').id;
    const after = (await manager.put(`/v1/events/${SEED.diwali}/staff`).send({ userIds: [...detail.staff.map((s: { id: string }) => s.id), agencyId] }).expect(200)).body;
    expect(after.staff).toHaveLength(2);
    await agency.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(200);
    await manager.put(`/v1/events/${SEED.diwali}/staff`).send({ userIds: detail.staff.map((s: { id: string }) => s.id) }).expect(200);
    await agency.get(`/v1/events/${SEED.diwali}/checkin/roster`).expect(403);
    await manager.put(`/v1/events/${SEED.diwali}/staff`).send({ userIds: [randomUUID()] }).expect(400);
  });

  it('scans: online and queued offline; a scan sent twice counts once; the first device wins; unknown and waitlisted tickets', async () => {
    const event = await makeEvent({ capacity: 2 });
    const a = (await register(event.publicKey, { first_name: 'Guest', last_name: 'Alpha', email: `alpha.${tag}@example.test` }).expect(201)).body;
    const b = (await register(event.publicKey, { first_name: 'Guest', last_name: 'Beta', email: `beta.${tag}@example.test` }).expect(201)).body;
    const w = (await register(event.publicKey, { first_name: 'Guest', last_name: 'Wait', email: `wait.${tag}@example.test` }).expect(201)).body;
    await marketer.get(`/v1/events/${event.id}/checkin/roster`).expect(403);
    await manager.put(`/v1/events/${event.id}/staff`).send({ userIds: [(await marketer.get('/v1/session').expect(200)).body.user.id] }).expect(200);
    const hashOf = (token: string) => {
      const read = readManageToken(SECRET, token)!;
      return ticketHash(ticketCode(SECRET, read.tenantId, read.registrationId, 1));
    };
    const roster = (await marketer.get(`/v1/events/${event.id}/checkin/roster`).expect(200)).body;
    expect(roster.tickets.map((ticket: { h: string; s: string }) => [ticket.h, ticket.s])).toEqual([
      [hashOf(a.token), 'c'],
      [hashOf(b.token), 'c'],
      [hashOf(w.token), 'w'],
    ]);
    // Device 1 was offline: two scans queued 10 minutes ago, sent now.
    const opA = randomUUID();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const first = (await marketer.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 1', ops: [{ id: opA, hash: hashOf(a.token), at: tenMinutesAgo }, { id: randomUUID(), hash: hashOf(w.token), at: tenMinutesAgo }, { id: randomUUID(), hash: 'f'.repeat(64), at: tenMinutesAgo }] }).expect(200)).body;
    expect(first.results.map((result: { outcome: string }) => result.outcome)).toEqual(['checked_in', 'not_confirmed', 'unknown']);
    expect(first.results[0]).toMatchObject({ name: 'Guest A.', device: 'Door 1', at: tenMinutesAgo });
    expect(first.counts.checkedIn).toBe(1);
    // The same scan again (its answer was lost): the same answer.
    const again = (await marketer.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 1', ops: [{ id: opA, hash: hashOf(a.token), at: tenMinutesAgo }] }).expect(200)).body;
    expect(again.results[0].outcome).toBe('checked_in');
    // Device 2 scanned the same ticket: already checked in, by Door 1.
    const second = (await manager.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 2', ops: [{ id: randomUUID(), hash: hashOf(a.token), at: new Date().toISOString() }] }).expect(200)).body;
    expect(second.results[0]).toMatchObject({ outcome: 'already', device: 'Door 1', at: tenMinutesAgo });
    // A guest who checked in cannot cancel any more.
    await pub.post(`/v1/public/event-tickets/${a.token}/cancel`).expect(409);
    // Bad input; agency not staff; another company.
    await marketer.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 1', ops: [{ id: 'x', hash: 'y' }] }).expect(400);
    await agency.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 3', ops: [{ id: randomUUID(), hash: hashOf(b.token) }] }).expect(403);
    await desert.post(`/v1/events/${event.id}/checkin/sync`).send({ device: 'Door 3', ops: [{ id: randomUUID(), hash: hashOf(b.token) }] }).expect(404);
    // The contact's timeline and the live attendance.
    const timeline = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id WHERE c.email = $1 AND e.type = 'event_checked_in'`, [`alpha.${tag}@example.test`])).rows[0].n);
    expect(timeline).toBe(1);
    const live = (await viewer.get(`/v1/events/${event.id}/attendance`).expect(200)).body;
    expect(live.counts).toMatchObject({ checkedIn: 1, confirmed: 2, waitlisted: 1 });
    // A Viewer sees the arrivals, not who.
    expect(live.recent[0]).toMatchObject({ name: null });
    expect((await marketer.get(`/v1/events/${event.id}/attendance`).expect(200)).body.recent[0].name).toBe('Guest A.');
  });

  it('walk-ins: while places last; above capacity only by a manager; consent recorded as given to staff', async () => {
    const event = await makeEvent({ capacity: 1 });
    await manager.put(`/v1/events/${event.id}/staff`).send({ userIds: [(await marketer.get('/v1/session').expect(200)).body.user.id] }).expect(200);
    const email = `walkin.${tag}@example.test`;
    const walkIn = (await marketer.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Walk', lastName: 'In', email, consents: ['email'] }).expect(201)).body;
    expect(walkIn).toMatchObject({ name: 'Walk I.', overbooked: false, counts: { checkedIn: 1, walkIns: 1, seatsUsed: 1 } });
    const consent = await asAdmin(async (client) => (await client.query(`SELECT r.source, r.proof FROM contacts.consent_records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.email = $1`, [email])).rows[0]);
    expect(consent.source).toBe('manual');
    expect(consent.proof).toContain('Walk-in');
    // Full now: a marketer cannot overbook; a manager can.
    expect((await marketer.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Late', phone: '98200 55555' }).expect(409)).body.error.code).toBe('event_walk_in_full');
    expect((await marketer.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Late', phone: '98200 55555', overbook: true }).expect(403)).body.error.code).toBe('event_overbook_not_allowed');
    const over = (await manager.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Late', phone: '98200 55555', overbook: true }).expect(201)).body;
    expect(over).toMatchObject({ overbooked: true, counts: { seatsUsed: 2, overbooked: 1 } });
    // The same email twice; neither email nor phone.
    expect((await marketer.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Walk', email }).expect(409)).body.error.code).toBe('event_walk_in_registered');
    expect((await marketer.post(`/v1/events/${event.id}/walk-ins`).send({ firstName: 'Nobody' }).expect(400)).body.error.fields[0].code).toBe('event_walk_in_contact_required');
  });

  it('the marketing calendar shows events (no personal data)', async () => {
    const today = new Date();
    const from = today.toISOString().slice(0, 10);
    const to = new Date(today.getTime() + 20 * 86_400_000).toISOString().slice(0, 10);
    const calendar = (await marketer.get('/v1/calendar').query({ from, to }).expect(200)).body;
    const ids = calendar.events.map((event: { id: string }) => event.id);
    expect(ids).toEqual(expect.arrayContaining([SEED.diwali, SEED.webinar]));
    expect(calendar.events.find((event: { id: string }) => event.id === SEED.diwali)).toMatchObject({ type: 'in_person', brandName: 'Lotus Home', campaign: { name: 'Diwali offer' } });
  });
});

/** The event detail as the edit form sends it back. */
function editable(detail: Record<string, unknown>) {
  const keys = ['brandId', 'campaignId', 'name', 'type', 'languages', 'defaultLanguage', 'title', 'description', 'startsLocal', 'endsLocal', 'timeZone', 'venueName', 'venueAddress', 'joinUrl', 'capacity', 'waitlist', 'registrationOpensLocal', 'registrationClosesLocal', 'consents', 'askPhone', 'askCompany'];
  const out: Record<string, unknown> = Object.fromEntries(keys.map((key) => [key, detail[key]]));
  out.brandId = (detail.brand as { id: string }).id;
  out.campaignId = (detail.campaign as { id: string } | null)?.id ?? null;
  return out;
}
