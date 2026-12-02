// @vitest-environment jsdom
// M04-02, M04-03: the Activities tab (list with totals, the hand-entry note, add with generated UTM
// tags and the tracked link with Copy, the consent note, a refused save shows the API's message,
// read-only for a Viewer) and the marketing calendar (month and week grids, holidays marked
// approximate, clashes, empty weeks, filters in the URL, keyboard move, campaign move with the
// re-approval confirm, the list view) — in EN / AR / HI.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { type CalendarData, calendarHref, rangeOf, readCalendarQuery, stepDate } from '@/lib/calendar';
import type { ActivitiesPage, Activity } from '@/lib/campaigns';
import { WhinUiProviders } from '../whin-ui-providers';
import { buildTrackedUrl, CampaignActivities } from './campaign-activities';
import { MarketingCalendar } from './marketing-calendar';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh, replace: vi.fn() }), usePathname: () => '/campaigns/calendar' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = MESSAGES.en;

const email: Activity = {
  id: 'a1',
  campaignId: 'c1',
  type: 'email',
  name: 'Diwali gift guide email',
  status: 'completed',
  startsAt: '2026-11-08T09:00',
  endsAt: '2026-11-08T09:30',
  owner: { id: 'u1', name: 'Arjun Mehta' },
  cost: '350000.5',
  destinationUrl: 'https://lotusretail.example/diwali',
  utm: { source: 'email', medium: 'email', campaign: 'diwali-offer', content: 'diwali-gift-guide-email' },
  utmCustom: false,
  trackedUrl: 'https://lotusretail.example/diwali?utm_source=email&utm_medium=email&utm_campaign=diwali-offer&utm_content=diwali-gift-guide-email',
  reach: 280000,
  clicks: 340,
  leads: 42,
  resultNote: '',
  messaging: true,
  sample: true,
  updatedAt: '2026-12-01T00:00:00Z',
};

const page = (can = { edit: true, results: true }, items: Activity[] = [email]): ActivitiesPage => ({
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  today: '2026-12-02',
  numberFormat: 'lakh',
  campaign: { id: 'c1', name: 'Diwali offer', status: 'running', channels: ['email', 'whatsapp'], startsOn: '2026-11-01', endsOn: '2026-12-15', budget: '1800000' },
  items,
  totals: { count: items.length, cost: items.length ? '350000.5' : null, reach: items.length ? 280000 : null, clicks: items.length ? 340 : null, leads: items.length ? 42 : null },
  owners: [{ id: 'u1', name: 'Arjun Mehta' }],
  can,
});

let fetchMock: ReturnType<typeof vi.fn>;
let current: ActivitiesPage;
beforeEach(() => {
  current = page();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/utm-preview')) return answer(200, { generated: { source: 'whatsapp', medium: 'messaging', campaign: 'diwali-offer', content: 'reminder' }, utm: {}, trackedUrl: null });
    if (url.endsWith('/activities') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.startsAt.startsWith('2027')) return answer(409, { error: { code: 'activity_outside_campaign', message: 'An activity must take place within its campaign’s dates.', fields: [] } });
      return answer(201, { ...email, id: 'a2' });
    }
    if (url.endsWith('/activities')) return answer(200, current);
    if (url.includes('/reschedule')) {
      const body = JSON.parse(String(init?.body));
      return body.dryRun ? answer(200, { startsOn: '2026-11-02', endsOn: '2026-12-16', reapproval: true }) : answer(200, { status: 'awaiting_approval' });
    }
    if (url.includes('/activities/') && init?.method === 'PATCH') return answer(200, email);
    return answer(200, {});
  });
  vi.stubGlobal('fetch', fetchMock);
  push.mockReset();
  refresh.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('Activities tab (M04-02)', () => {
  it.each(['en', 'ar', 'hi'] as const)('lists activities with totals in lakh grouping and says results are typed in by hand (%s)', async (locale) => {
    const m = MESSAGES[locale];
    renderIn(locale, <CampaignActivities campaignId="c1" userId="u1" />);
    expect((await screen.findAllByText('Diwali gift guide email')).length).toBeGreaterThan(0);
    expect(screen.getByText(m['campaigns.activity.handEntered'])).toBeInTheDocument();
    expect(document.body.textContent).toContain('3,50,000.50');
    expect(document.body.textContent).toContain('2,80,000');
    expect(screen.getAllByText(m['campaigns.activityType.email']).length).toBeGreaterThan(0);
  });

  it('adds an activity: generated UTM tags with Copy, the consent note, then a refusal outside the dates shows the message', async () => {
    renderIn('en', <CampaignActivities campaignId="c1" userId="u1" />);
    fireEvent.click(await screen.findByRole('button', { name: en['campaigns.activity.add'] }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.type'], { exact: false }), { target: { value: 'whatsapp' } });
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.name'], { exact: false }), { target: { value: 'Reminder' } });
    expect(within(sheet).getByText(en['campaigns.activity.consent'].replace('{channel}', 'WhatsApp'))).toBeInTheDocument();
    await waitFor(() => expect(within(sheet).getAllByText('messaging').length).toBeGreaterThan(0));
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.destination']), { target: { value: 'https://lotusretail.example/x' } });
    expect(within(sheet).getByText('https://lotusretail.example/x?utm_source=whatsapp&utm_medium=messaging&utm_campaign=diwali-offer&utm_content=reminder')).toBeInTheDocument();
    expect(within(sheet).getAllByRole('button', { name: new RegExp(en['campaigns.activity.copy']) }).length).toBe(5);
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.startDate'], { exact: false }), { target: { value: '2027-01-05' } });
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.endDate'], { exact: false }), { target: { value: '2027-01-05' } });
    fireEvent.click(within(sheet).getByRole('button', { name: en['campaigns.activity.save'] }));
    expect(await within(sheet).findByText('An activity must take place within its campaign’s dates.')).toBeInTheDocument();
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/activities') && init?.method === 'POST')![1].body));
    expect(sent).toMatchObject({ type: 'whatsapp', name: 'Reminder', startsAt: '2027-01-05T10:00', destinationUrl: 'https://lotusretail.example/x', ownerId: 'u1' });
    expect(sent.utm).toBeUndefined();
  });

  it('own UTM tags are sent as typed; a messaging channel the campaign lacks is explained', async () => {
    renderIn('en', <CampaignActivities campaignId="c1" userId="u1" />);
    fireEvent.click(await screen.findByRole('button', { name: en['campaigns.activity.add'] }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.type'], { exact: false }), { target: { value: 'sms' } });
    expect(within(sheet).getByText(en['campaigns.activity.channelMissing'].replaceAll('{channel}', 'SMS'))).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.type'], { exact: false }), { target: { value: 'social' } });
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.field.name'], { exact: false }), { target: { value: 'Reel' } });
    await waitFor(() => expect(within(sheet).getAllByText('messaging').length).toBeGreaterThan(0));
    fireEvent.click(within(sheet).getByLabelText(en['campaigns.activity.utm.override']));
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.activity.utm.source'], { exact: false }), { target: { value: 'instagram' } });
    fireEvent.click(within(sheet).getByRole('button', { name: en['campaigns.activity.save'] }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/activities') && init?.method === 'POST')).toBe(true));
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/activities') && init?.method === 'POST')![1].body));
    expect(sent.utm).toEqual({ source: 'instagram', medium: 'messaging', campaign: 'diwali-offer', content: 'reminder' });
  });

  it('a Viewer opens an activity read-only (no Add, no Save)', async () => {
    current = page({ edit: false, results: false });
    renderIn('en', <CampaignActivities campaignId="c1" userId="u9" />);
    expect((await screen.findAllByText('Diwali gift guide email')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: en['campaigns.activity.add'] })).toBeNull();
    fireEvent.click(screen.getAllByText('Diwali gift guide email')[0]!);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryByRole('button', { name: en['campaigns.activity.save'] })).toBeNull();
    expect(within(sheet).getByText(email.trackedUrl!)).toBeInTheDocument();
  });

  it('builds the tracked link like the server', () => {
    expect(buildTrackedUrl('https://a.example/p?utm_source=x#k', { source: 's', medium: 'm', campaign: 'c', content: 'n' })).toBe('https://a.example/p?utm_source=s&utm_medium=m&utm_campaign=c&utm_content=n#k');
    expect(buildTrackedUrl('javascript:alert(1)', { source: 's', medium: 'm', campaign: 'c', content: 'n' })).toBeNull();
  });
});

const calendar = (edit = true): CalendarData => ({
  from: '2026-10-26',
  to: '2026-12-06',
  today: '2026-11-10',
  timeZone: 'Asia/Kolkata',
  country: 'IN',
  currency: 'INR',
  numberFormat: 'lakh',
  activities: [
    { id: 'a1', campaignId: 'c1', campaignName: 'Diwali offer', brandId: 'b1', brandName: 'Lotus Home', type: 'email', name: 'Gift guide email', status: 'scheduled', startsAt: '2026-11-08T09:00', endsAt: '2026-11-08T09:30', startsOn: '2026-11-08', endsOn: '2026-11-08', owner: { id: 'u1', name: 'Arjun Mehta' }, cost: '3500', utm: { source: 'email', medium: 'email', campaign: 'diwali-offer', content: 'gift' }, can: { move: edit } },
  ],
  campaigns: [{ id: 'c1', name: 'Diwali offer', status: 'running', brandId: 'b1', brandName: 'Lotus Home', channels: ['email'], startsOn: '2026-11-01', endsOn: '2026-12-15', can: { move: edit } }],
  holidays: [
    { id: 'diwali-2026', name: { en: 'Diwali', ar: 'ديوالي', hi: 'दिवाली' }, kind: 'festival', startsOn: '2026-11-08', endsOn: '2026-11-08', approximate: true },
    { id: 'christmas-2026', name: { en: 'Christmas', ar: 'عيد الميلاد', hi: 'क्रिसमस' }, kind: 'holiday', startsOn: '2026-12-25', endsOn: '2026-12-25', approximate: false },
  ],
  clashes: [{ date: '2026-11-08', type: 'email', brandId: 'b1', count: 3, activityIds: ['a1'] }],
  emptyWeeks: ['2026-11-16'],
  rules: { clashOver: 2 },
  can: { edit },
});

describe('Marketing calendar (M04-03)', () => {
  it('works out the views and keeps them in the URL', () => {
    expect(rangeOf('month', '2026-11-10')).toMatchObject({ from: '2026-10-26', to: '2026-12-06', monthStart: '2026-11-01', monthEnd: '2026-11-30' });
    expect(rangeOf('month', '2026-11-10').days).toHaveLength(42);
    expect(rangeOf('week', '2026-11-10')).toMatchObject({ from: '2026-11-09', to: '2026-11-15' });
    expect(stepDate('month', '2026-12-31', 1)).toBe('2027-01-01');
    expect(stepDate('week', '2026-11-10', -1)).toBe('2026-11-03');
    expect(readCalendarQuery({ view: 'week', date: '2026-02-30x', channel: 'email', brand: "'; drop" }, '2026-12-02')).toEqual({ view: 'week', date: '2026-12-02', channel: 'email' });
    expect(calendarHref({ view: 'week', date: '2026-11-10', channel: 'email' })).toBe('/campaigns/calendar?view=week&date=2026-11-10&channel=email');
  });

  it.each(['en', 'ar', 'hi'] as const)('month view: activities, campaign spans, holidays marked approximate, clashes and empty weeks (%s)', (locale) => {
    const m = MESSAGES[locale];
    renderIn(locale, <MarketingCalendar data={calendar()} query={{ view: 'month', date: '2026-11-10' }} campaigns={[{ id: 'c1', name: 'Diwali offer' }]} brands={[{ id: 'b1', name: 'Lotus Home' }]} />);
    expect(screen.getAllByText(m['calendar.title']).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Gift guide email').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Diwali offer').length).toBeGreaterThan(0);
    expect(screen.getAllByText(m['calendar.approximate'].replace('{name}', locale === 'en' ? 'Diwali' : locale === 'ar' ? 'ديوالي' : 'दिवाली')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(m['calendar.clash'].replace('{n}', '3').replace('{channel}', m['campaigns.activityType.email'])).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.mkt-cal-day.is-quiet')).toHaveLength(7);
    expect(document.querySelector('[data-date="2026-11-08"]')?.getAttribute('aria-label')).toContain(m['calendar.weekdayLong.7']);
  });

  it('filters and views change the URL', () => {
    renderIn('en', <MarketingCalendar data={calendar()} query={{ view: 'month', date: '2026-11-10' }} campaigns={[{ id: 'c1', name: 'Diwali offer' }]} brands={[{ id: 'b1', name: 'Lotus Home' }]} />);
    fireEvent.change(screen.getByLabelText(en['calendar.filter.channel']), { target: { value: 'email' } });
    expect(push).toHaveBeenCalledWith('/campaigns/calendar?date=2026-11-10&channel=email');
    fireEvent.change(screen.getByLabelText(en['calendar.filter.brand']), { target: { value: 'b1' } });
    expect(push).toHaveBeenCalledWith('/campaigns/calendar?date=2026-11-10&brand=b1');
    fireEvent.click(screen.getByRole('button', { name: en['calendar.view.week'] }));
    expect(push).toHaveBeenCalledWith('/campaigns/calendar?view=week&date=2026-11-10');
    fireEvent.click(screen.getByRole('button', { name: en['calendar.next'] }));
    expect(push).toHaveBeenCalledWith('/campaigns/calendar?date=2026-12-01');
  });

  it('week view shows each day with its activities', () => {
    renderIn('en', <MarketingCalendar data={calendar()} query={{ view: 'week', date: '2026-11-08' }} campaigns={[]} brands={[]} />);
    expect(document.querySelectorAll('.mkt-cal-week .mkt-cal-day')).toHaveLength(7);
    expect(screen.getAllByText('Gift guide email').length).toBeGreaterThan(0);
  });

  it('keyboard: open an activity and move it a day later (no drag needed)', async () => {
    renderIn('en', <MarketingCalendar data={calendar()} query={{ view: 'month', date: '2026-11-10' }} campaigns={[]} brands={[]} />);
    const entry = document.querySelector<HTMLButtonElement>('.mkt-cal-item')!;
    entry.focus();
    fireEvent.click(entry);
    const dialog = await screen.findByRole('dialog', { name: 'Gift guide email' });
    fireEvent.click(within(dialog).getByRole('button', { name: en['calendar.dayLater'] }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/activities/a1') && init?.method === 'PATCH')).toBe(true));
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/activities/a1'))![1].body));
    expect(sent).toEqual({ startsAt: '2026-11-09T09:00', endsAt: '2026-11-09T09:30' });
    expect(refresh).toHaveBeenCalled();
  });

  it('drag a campaign to another day: confirm says it goes back for approval, then sends it', async () => {
    renderIn('en', <MarketingCalendar data={calendar()} query={{ view: 'month', date: '2026-11-10' }} campaigns={[]} brands={[]} />);
    const span = document.querySelector<HTMLButtonElement>('.mkt-cal-span')!;
    const store: Record<string, string> = {};
    const dataTransfer = { setData: (k: string, v: string) => (store[k] = v), getData: (k: string) => store[k] ?? '', effectAllowed: '' };
    fireEvent.dragStart(span, { dataTransfer });
    fireEvent.drop(document.querySelector('[data-date="2026-11-02"]')!, { dataTransfer });
    const dialog = await screen.findByRole('dialog', { name: en['calendar.confirmTitle'] });
    expect(within(dialog).getByText(en['calendar.confirmReapproval'])).toBeInTheDocument();
    expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).includes('/reschedule'))![1].body))).toEqual({ shiftDays: 1, dryRun: true });
    fireEvent.click(within(dialog).getByRole('button', { name: en['calendar.confirmSend'] }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/reschedule'))).toHaveLength(2));
    expect(JSON.parse(String(fetchMock.mock.calls.filter(([url]) => String(url).includes('/reschedule'))[1]![1].body))).toEqual({ shiftDays: 1 });
  });

  it('a Viewer cannot move anything; the list view lists the days', async () => {
    renderIn('hi', <MarketingCalendar data={calendar(false)} query={{ view: 'agenda', date: '2026-11-10' }} campaigns={[]} brands={[]} />);
    expect(document.querySelector('.mkt-cal')).toBeNull();
    expect(document.querySelector('.calendar-agenda-wrap.is-chosen')).not.toBeNull();
    fireEvent.click(screen.getAllByText('Gift guide email')[0]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: MESSAGES.hi['calendar.dayLater'] })).toBeNull();
    expect(within(dialog).getByText(MESSAGES.hi['calendar.readOnly'])).toBeInTheDocument();
  });
});
