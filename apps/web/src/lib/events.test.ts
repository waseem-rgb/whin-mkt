// M14-03: the check-in app's offline logic — reading a ticket, answering a scan from the roster
// without a connection, the queue, the server's answers (first scan wins) and the store.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applySync, bodyOf, newIdempotencyKey, promoBodyOf, promoInputOf, ticketBodyOf, ticketInputOf, type CheckInState, hashTicket, inputOf, localCounts, memoryStore, nextBatch, type Roster, readTicketText, rosterExpired, FORGET_ROSTER_STATUSES, SYNC_BATCH, scanTicket, stateFromRoster, type EventSummary } from './events';

const CODE = 'AbCdEf012345_-ghIJklmn';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const roster = (tickets: Roster['tickets']): Roster => ({
  event: { id: 'e1', name: 'Diwali evening', title: 'Diwali evening', type: 'in_person', status: 'published', startsAt: '2026-12-07T13:30:00.000Z', endsAt: '2026-12-07T16:30:00.000Z', timeZone: 'Asia/Kolkata', brand: 'Lotus Home', consents: ['email'], consentTexts: { email: 'Emails from Lotus Home' } },
  tickets,
  counts: { confirmed: 2, waitlisted: 1, awaitingEmail: 0, cancelled: 0, checkedIn: 0, walkIns: 0, inPerson: 2, online: 0, inPersonCheckedIn: 0, overbooked: 0, capacity: 2, seatsUsed: 2, placesLeft: 0, lastCheckInAt: null },
  can: { walkIn: true, overbook: false },
  at: '2026-12-07T13:00:00.000Z',
});

const A = sha('code-a');
const B = sha('code-b');
const W = sha('code-w');
const base = () => stateFromRoster(roster([
  { h: A, n: 'Priya S.', m: 'in_person', s: 'c', at: null },
  { h: B, n: 'Arjun M.', m: 'in_person', s: 'c', at: null },
  { h: W, n: 'Meera K.', m: 'in_person', s: 'w', at: null },
]));
let ids = 0;
const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
const now = new Date('2026-12-07T13:40:00.000Z');

describe('Reading a ticket (M14-03)', () => {
  it('takes the QR text or the typed code (spaces between groups ignored), nothing else', () => {
    expect(readTicketText(`WHIN-T1:${CODE}`)).toBe(CODE);
    expect(readTicketText(`whin-t1:${CODE}`)).toBe(CODE);
    expect(readTicketText(' AbCdEf 012345 _-ghIJ klmn ')).toBe(CODE);
    expect(readTicketText('https://example.test/')).toBeNull();
    expect(readTicketText('WHIN-T1:short')).toBeNull();
  });

  it('hashes the code as the API stores it (SHA-256 hex)', async () => {
    expect(await hashTicket(CODE)).toBe(sha(CODE));
  });
});

describe('Scanning without a connection (M14-03)', () => {
  it('checks a confirmed guest in at once and queues the scan', () => {
    const { state, result } = scanTicket(base(), A, now, newId);
    expect(result).toMatchObject({ outcome: 'checked_in', name: 'Priya S.', mode: 'in_person', at: now.toISOString() });
    expect(state.queue).toEqual([{ id: result.queued!.id, hash: A, at: now.toISOString() }]);
    expect(state.tickets[A]!.at).toBe(now.toISOString());
    expect(localCounts(state)).toEqual({ expected: 2, checkedIn: 1, waiting: 1 });
  });

  it('a second scan of the same ticket says "already checked in" and queues nothing', () => {
    const first = scanTicket(base(), A, now, newId).state;
    const second = scanTicket(first, A, new Date(now.getTime() + 60_000), newId);
    expect(second.result).toMatchObject({ outcome: 'already', name: 'Priya S.', at: now.toISOString(), queued: null });
    expect(second.state.queue).toHaveLength(1);
  });

  it('refuses a waitlisted ticket and an unknown one', () => {
    expect(scanTicket(base(), W, now, newId).result).toMatchObject({ outcome: 'not_confirmed', name: 'Meera K.', queued: null });
    expect(scanTicket(base(), sha('nope'), now, newId).result).toMatchObject({ outcome: 'unknown', name: null, queued: null });
  });

  it('a fresh roster keeps scans not yet sent as checked in', () => {
    const scanned = scanTicket(base(), A, now, newId).state;
    const again = stateFromRoster(roster([{ h: A, n: 'Priya S.', m: 'in_person', s: 'c', at: null }]), scanned.queue);
    expect(again.tickets[A]!.at).toBe(now.toISOString());
    expect(again.queue).toHaveLength(1);
  });
});

describe('Sending the queue (M14-03, WD-193)', () => {
  it('answered scans leave the queue; the server time is kept', () => {
    const scanned = scanTicket(base(), A, now, newId).state;
    const sent = nextBatch(scanned);
    const after = applySync(scanned, sent, [{ id: sent[0]!.id, outcome: 'checked_in', name: 'Priya S.', at: now.toISOString(), device: 'device-a', mode: 'in_person' }], 'device-a');
    expect(after.queue).toEqual([]);
    expect(after.conflicts).toEqual([]);
    expect(after.tickets[A]!.at).toBe(now.toISOString());
  });

  it('another device first: shown as a conflict with that device and its time', () => {
    const scanned = scanTicket(base(), B, now, newId).state;
    const sent = nextBatch(scanned);
    const earlier = '2026-12-07T13:35:00.000Z';
    const after = applySync(scanned, sent, [{ id: sent[0]!.id, outcome: 'already', name: 'Arjun M.', at: earlier, device: 'device-b', mode: 'in_person' }], 'device-a');
    expect(after.queue).toEqual([]);
    expect(after.conflicts).toEqual([{ id: sent[0]!.id, name: 'Arjun M.', at: earlier, device: 'device-b' }]);
    expect(after.tickets[B]!.at).toBe(earlier);
  });

  it('a ticket cancelled since the roster was taken is no longer checked in here', () => {
    const scanned = scanTicket(base(), B, now, newId).state;
    const sent = nextBatch(scanned);
    const after = applySync(scanned, sent, [{ id: sent[0]!.id, outcome: 'unknown', name: null, at: null, device: null, mode: null }], 'device-a');
    expect(after.tickets[B]!.at).toBeNull();
    expect(after.conflicts[0]).toMatchObject({ name: 'Arjun M.', at: null });
  });

  it('scans not answered (a lost reply) stay queued and are sent again with the same id', () => {
    let state: CheckInState = base();
    state = scanTicket(state, A, now, newId).state;
    state = scanTicket(state, B, now, newId).state;
    const sent = nextBatch(state);
    const after = applySync(state, sent, [{ id: sent[0]!.id, outcome: 'checked_in', name: 'Priya S.', at: now.toISOString(), device: 'device-a', mode: 'in_person' }], 'device-a');
    expect(after.queue).toEqual([sent[1]]);
  });

  it('sends at most one batch of the oldest scans at a time', () => {
    const queue = Array.from({ length: SYNC_BATCH + 5 }, (_, i) => ({ id: newId(), hash: A, at: new Date(now.getTime() + i).toISOString() }));
    const batch = nextBatch({ tickets: {}, queue, conflicts: [] });
    expect(batch).toHaveLength(SYNC_BATCH);
    expect(batch[0]).toBe(queue[0]);
  });
});

describe('The device store (M14-03, WD-192)', () => {
  it('keeps the roster and the queue per event, and forgets them', async () => {
    const store = memoryStore();
    const scanned = scanTicket(base(), A, now, newId).state;
    await store.saveRoster('e1', roster([{ h: A, n: 'Priya S.', m: 'in_person', s: 'c', at: null }]));
    await store.saveQueue('e1', scanned.queue);
    const kept = await store.load('e1');
    expect(kept.roster!.tickets).toHaveLength(1);
    expect(kept.queue).toEqual(scanned.queue);
    expect((await store.load('e2')).roster).toBeNull();
    await store.clear('e1');
    expect(await store.load('e1')).toEqual({ roster: null, queue: [] });
  });

  it('CW1: a kept guest list is forgotten a day after the event ended, and when the server says no (signed out, not staff, gone)', () => {
    const kept = { event: { endsAt: '2026-12-04T12:00:00.000Z' } } as Pick<Roster, 'event'>;
    expect(rosterExpired(kept, new Date('2026-12-05T11:59:00.000Z'))).toBe(false);
    expect(rosterExpired(kept, new Date('2026-12-05T12:00:00.000Z'))).toBe(true);
    expect(FORGET_ROSTER_STATUSES).toEqual([401, 403, 404]);
  });

  it('the roster holds no email address or phone number', () => {
    const text = JSON.stringify(roster([{ h: A, n: 'Priya S.', m: 'in_person', s: 'c', at: null }]).tickets);
    expect(text).not.toMatch(/@|\+\d{6,}/);
  });
});

describe('The event form (M14-01)', () => {
  it('sends empty boxes as null; an online event has no venue, an in-person one no join link', () => {
    const event = { brand: { id: 'b' }, campaign: null, name: 'Webinar', type: 'online', languages: ['en'], defaultLanguage: 'en', title: { en: 'Webinar' }, description: {}, startsLocal: '2026-12-18T18:00', endsLocal: '2026-12-18T19:00', timeZone: 'Asia/Kolkata', venueName: 'Showroom', venueAddress: null, joinUrl: 'https://meet.lotus-home.example/x', capacity: null, waitlist: true, registrationOpensLocal: null, registrationClosesLocal: null, consents: ['email'], askPhone: true, askCompany: false } as unknown as EventSummary;
    const body = bodyOf(inputOf(event));
    expect(body).toMatchObject({ venueName: null, venueAddress: null, joinUrl: 'https://meet.lotus-home.example/x', capacity: null, registrationOpensLocal: null });
    expect(bodyOf({ ...inputOf(event), type: 'in_person', capacity: '30' })).toMatchObject({ joinUrl: null, venueName: 'Showroom', capacity: 30 });
    expect(inputOf({ ...event, joinUrl: 'hidden' }).joinUrl).toBe('');
  });
});

describe('Public addresses (M14-01, M14-03)', () => {
  it('event pages and the check-in manifest need no sign-in; the check-in app does', async () => {
    const { isPublicPage } = await import('./session');
    expect(isPublicPage('/e/ev_lotushome_diwali_01')).toBe(true);
    expect(isPublicPage('/e/ticket/abc')).toBe(true);
    expect(isPublicPage('/checkin/e7e00000-0000-4000-8000-110000000001/manifest.webmanifest')).toBe(true);
    expect(isPublicPage('/checkin/e7e00000-0000-4000-8000-110000000001')).toBe(false);
    expect(isPublicPage('/events')).toBe(false);
    // M14-02: the buyer pays on the mock pages without a team sign-in.
    expect(isPublicPage('/pay/mock/abc')).toBe(true);
    expect(isPublicPage('/pay/finance/abc')).toBe(true);
    expect(isPublicPage('/payments')).toBe(false);
  });
});

describe('Tickets and promo codes in the form (M14-02)', () => {
  it('turns the ticket form into the API body: free tickets cost 0, empty fields become null', () => {
    const input = { ...ticketInputOf(null), name: { en: 'VIP preview' }, price: ' 1499.00 ', capacity: '10' };
    expect(ticketBodyOf(input, 0)).toMatchObject({ kind: 'paid', price: '1499.00', capacity: 10, salesStartLocal: null, salesEndLocal: null, position: 0, status: 'active' });
    expect(ticketBodyOf({ ...input, kind: 'free', capacity: '' }, 1)).toMatchObject({ kind: 'free', price: '0', capacity: null, position: 1 });
  });

  it('keeps a fixed discount as a decimal string and a percentage as a number', () => {
    const input = { ...promoInputOf(null), code: ' diwali10 ', kind: 'percent' as const, value: '10' };
    expect(promoBodyOf(input)).toMatchObject({ code: 'diwali10', kind: 'percent', value: 10, maxUses: null, validFromLocal: null });
    expect(promoBodyOf({ ...input, kind: 'fixed', value: ' 150.50 ', maxUses: '20' })).toMatchObject({ kind: 'fixed', value: '150.50', maxUses: 20 });
  });

  it('makes an idempotency key the API accepts (16 to 64 letters, digits, - or _)', () => {
    const key = newIdempotencyKey(() => '0f8e5b2c-1d3a-4b6c-9e7f-a1b2c3d4e5f6');
    expect(key).toBe('reg-0f8e5b2c-1d3a-4b6c-9e7f-a1b2c3d4e5f6');
    expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });
});
