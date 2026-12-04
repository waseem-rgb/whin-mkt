// @vitest-environment jsdom
// M14-01 / M14-03 screens: the check-in app scanning without a connection and sending the queue
// when back online (first scan wins), the event's public registration (WD-89 check-email), and the
// event list in Arabic.
import { createHash } from 'node:crypto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { EventList, PublicEventPage, Roster } from '@/lib/events';
import { WhinUiProviders } from '../whin-ui-providers';
import { CheckInApp } from './checkin-app';
import { EventRegistration } from './event-public';
import { EventsList } from './events-list';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/events' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const CODE_A = 'AAAAAAaaaaaa111111_-zz';
const CODE_B = 'BBBBBBbbbbbb222222_-yy';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const counts = { confirmed: 2, waitlisted: 0, awaitingEmail: 0, cancelled: 0, checkedIn: 0, walkIns: 0, inPerson: 2, online: 0, inPersonCheckedIn: 0, overbooked: 0, capacity: 30, seatsUsed: 2, placesLeft: 28, lastCheckInAt: null };
const EVENT_ID = 'e7e00000-0000-4000-8000-110000000001';
const roster: Roster = {
  event: { id: EVENT_ID, name: 'Diwali', title: 'Diwali showroom evening', type: 'in_person', status: 'published', startsAt: '2026-12-07T13:30:00.000Z', endsAt: '2026-12-07T16:30:00.000Z', timeZone: 'Asia/Kolkata', brand: 'Lotus Home', consents: ['email'], consentTexts: { email: 'I agree to emails from Lotus Home' } },
  tickets: [
    { h: sha(CODE_A), n: 'Priya S.', m: 'in_person', s: 'c', at: null },
    { h: sha(CODE_B), n: 'Arjun M.', m: 'in_person', s: 'c', at: null },
  ],
  counts,
  can: { walkIn: true, overbook: false },
  at: '2026-12-07T13:00:00.000Z',
};

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value });
}

describe('Check-in app (M14-03)', () => {
  let calls: { url: string; body: unknown }[];
  let syncAnswer: (ops: { id: string }[]) => unknown;

  beforeEach(() => {
    calls = [];
    syncAnswer = (ops) => ({ results: ops.map((op) => ({ id: op.id, outcome: 'checked_in', name: 'Priya S.', at: '2026-12-07T13:40:00.000Z', device: 'device-x', mode: 'in_person' })), counts: { ...counts, checkedIn: 1, inPersonCheckedIn: 1 } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ url, body });
        if (url.endsWith('/checkin/roster')) return new Response(JSON.stringify(roster), { status: 200 });
        if (url.endsWith('/checkin/sync')) return new Response(JSON.stringify(syncAnswer(body.ops)), { status: 200 });
        return new Response(JSON.stringify({ counts }), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setOnline(true);
    window.localStorage.clear();
  });

  it('scans offline from the roster, queues the scan, and sends it when the connection is back', async () => {
    setOnline(true);
    renderIn('en', <CheckInApp eventId={EVENT_ID} />);
    expect(await screen.findByRole('heading', { name: 'Diwali showroom evening' })).toBeTruthy();
    // The connection drops.
    setOnline(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(await screen.findByText('No connection')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Ticket code'), { target: { value: `WHIN-T1:${CODE_A}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Welcome, Priya S.')).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith('/checkin/sync'))).toBe(false);
    // The same ticket again: already checked in (on this device).
    fireEvent.change(screen.getByLabelText('Ticket code'), { target: { value: CODE_A } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Priya S. is already checked in')).toBeTruthy();
    // Back online: the one waiting scan is sent with this device's name.
    setOnline(true);
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(calls.filter((call) => call.url.endsWith('/checkin/sync'))).toHaveLength(1));
    const sync = calls.find((call) => call.url.endsWith('/checkin/sync'))!.body as { device: string; ops: { hash: string }[] };
    expect(sync.ops).toEqual([expect.objectContaining({ hash: sha(CODE_A) })]);
    expect(sync.device).toMatch(/^device-[A-Za-z0-9]{1,8}$/);
  });

  it('shows "already checked in" when another device was first', async () => {
    syncAnswer = (ops) => ({ results: ops.map((op) => ({ id: op.id, outcome: 'already', name: 'Arjun M.', at: '2026-12-07T13:35:00.000Z', device: 'device-gate2', mode: 'in_person' })), counts });
    renderIn('en', <CheckInApp eventId={EVENT_ID} />);
    await screen.findByRole('heading', { name: 'Diwali showroom evening' });
    fireEvent.change(screen.getByLabelText('Ticket code'), { target: { value: CODE_B } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText(/Arjun M\. was already checked in at .*\(device-gate2\)\./)).toBeTruthy();
  });

  it('says so for a code that is not a ticket, in Arabic too', async () => {
    renderIn('ar', <CheckInApp eventId={EVENT_ID} />);
    await screen.findByRole('heading', { name: 'Diwali showroom evening' });
    fireEvent.change(screen.getByLabelText('رمز التذكرة'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الحضور' }));
    expect(await screen.findByText('ليس رمز تذكرة')).toBeTruthy();
  });
});

describe('Event registration (M14-01)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  const page: PublicEventPage = {
    key: 'ev_lotushome_diwali_01',
    title: 'Diwali showroom evening',
    description: '',
    type: 'in_person',
    startsAt: '2026-12-07T13:30:00.000Z',
    endsAt: '2026-12-07T16:30:00.000Z',
    timeZone: 'Asia/Kolkata',
    when: '7 Dec 2026, 19:00–22:00 (IST)',
    venueName: 'Lotus Home showroom',
    venueAddress: 'MG Road',
    brand: 'Lotus Home',
    language: 'en',
    languages: ['en'],
    direction: 'ltr',
    state: 'open',
    placesLeft: 3,
    form: {
      key: 'ev_lotushome_diwali_01',
      brand: 'Lotus Home',
      language: 'en',
      languages: ['en'],
      direction: 'ltr',
      closed: false,
      title: '',
      intro: '',
      submitLabel: 'Register',
      fields: [{ key: 'email', type: 'email', label: 'Email', help: '', required: true, options: [], minLength: null, maxLength: null, min: null, max: null, defaultCountry: null }],
      consents: [{ purpose: 'email', text: 'Emails from Lotus Home' }],
      notice: { text: 'Privacy notice', url: null },
      token: 'start-token',
      challenge: { kind: 'none', bits: 0 },
      captcha: 'none',
      minSeconds: 3,
    },
  };

  it('sends to the event endpoint with the consent box unticked by default; a new address must be confirmed first', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'check_email', token: null }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <EventRegistration event={page} />);
    expect((screen.getByRole('checkbox', { name: 'Emails from Lotus Home' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: /^Email/ }), { target: { value: 'guest@lotus-guests.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByText('Please check your email')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/public/events/ev_lotushome_diwali_01/register');
    expect(JSON.parse(String(init.body))).toMatchObject({ token: 'start-token', language: 'en', answers: { email: 'guest@lotus-guests.example' }, consents: [] });
  });
  it('M14-02: offers the tickets, sends the chosen one with the promo code and an idempotency key, and goes to the payment page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'pending_payment', token: 'tok', checkoutUrl: '/pay/mock/abc' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const paid: PublicEventPage = {
      ...page,
      hasPromo: true,
      ticketTypes: [
        { id: 't-vip', name: 'VIP preview', description: 'Early entry', kind: 'paid', price: '1499.00', currency: 'INR', state: 'on_sale' },
        { id: 't-free', name: 'Showroom entry', description: '', kind: 'free', price: '0', currency: 'INR', state: 'sold_out' },
      ],
    };
    renderIn('en', <EventRegistration event={paid} />);
    expect((screen.getByRole('radio', { name: /Showroom entry/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('Sold out')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /VIP preview/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /Promo code/ }), { target: { value: ' diwali10 ' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^Email/ }), { target: { value: 'guest@lotus-guests.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/pay/mock/abc'));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ ticketTypeId: 't-vip', promoCode: 'diwali10' });
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });
});

describe('Events list (M14-01)', () => {
  it('shows the KPIs and the events in Arabic', () => {
    const list: EventList = {
      items: [
        {
          id: EVENT_ID, name: 'Diwali showroom evening', type: 'in_person', status: 'published', state: 'waitlist', brand: { id: 'b', name: 'Lotus Home' }, campaign: null, languages: ['en'], defaultLanguage: 'en', title: { en: 'Diwali' }, description: {},
          startsAt: '2026-12-07T13:30:00.000Z', endsAt: '2026-12-07T16:30:00.000Z', startsLocal: '2026-12-07T19:00', endsLocal: '2026-12-07T22:00', timeZone: 'Asia/Kolkata', companyTimeZone: 'Asia/Kolkata', venueName: 'Showroom', venueAddress: null, joinUrl: null,
          capacity: 30, waitlist: true, registrationOpensLocal: null, registrationClosesLocal: null, consents: ['email'], askPhone: true, askCompany: false, publicUrl: null, publicKey: 'ev_x', counts: { ...counts, confirmed: 30, waitlisted: 3, inPerson: 30, seatsUsed: 30, placesLeft: 0 }, sample: true, createdByName: 'Owner', updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      kpis: { upcoming: 1, registrations: 33, waitlisted: 3, lastCheckInRate: null },
      canCreate: false,
    };
    renderIn('ar', <EventsList list={list} options={null} timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: 'الفعاليات', level: 1 })).toBeTruthy();
    expect(screen.getAllByText('قائمة الانتظار فقط').length).toBeGreaterThan(0);
    expect(screen.getAllByText('30 من 30').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'فعالية جديدة' })).toBeNull();
  });
});
