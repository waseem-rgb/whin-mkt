// @vitest-environment jsdom
// M10-01, M10-05: Home's key figures (change, links, money per currency, hidden without budget:view,
// empty state), saved dashboards and the Analyst weekly report pages, in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { DashboardList, Figure, HomeFigures, ReportsOverview, WeeklyReport } from '@/lib/analytics';
import { WhinUiProviders } from '../whin-ui-providers';
import { DashboardsPage } from './dashboards';
import { HomeFiguresCard } from './home-figures';
import { WeeklyReportPage, WeeklyReportsPage } from './weekly-reports';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/analytics/reports' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = (key: string, values: Record<string, string> = {}): string => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), (MESSAGES.en as Record<string, string>)[key] ?? key);
const ar = (key: string): string => (MESSAGES.ar as Record<string, string>)[key] ?? key;

const fig = (value: string | null, previous: string | null, change: string | null, direction: Figure['direction'], unit: Figure['unit'] = 'count'): Figure => ({ value, previous, change, direction, unit });
const figures: HomeFigures = {
  from: '2026-11-04',
  to: '2026-12-03',
  days: 30,
  previous: { from: '2026-10-05', to: '2026-11-03' },
  brandId: null,
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  timeZone: 'Asia/Kolkata',
  companyCurrency: 'INR',
  moneyVisible: true,
  revenueSource: 'mkt',
  financeNote: null,
  empty: false,
  counts: {
    leads: fig('12', '4', '200.0', 'up'),
    mqls: fig('6', '6', '0.0', 'flat'),
    sqls: fig('3', '0', null, 'up'),
    mqlToSql: fig('50.0', '60.0', '-10.0', 'down', 'percent'),
    won: fig('1', null, null, null),
    emailSent: fig('40', '10', '300.0', 'up'),
    emailOpenRate: fig('25.0', '20.0', '5.0', 'up', 'percent'),
    emailClickRate: fig('5.0', '5.0', '0.0', 'flat', 'percent'),
    whatsappSent: fig('8', '0', null, 'up'),
    whatsappReadRate: fig('75.0', null, null, null, 'percent'),
    activeJourneys: fig('2', null, null, null),
  },
  money: [
    { currency: 'INR', spend: fig('25000.00', '10000.00', '150.0', 'up', 'money'), costPerLead: fig('2083.33', '2500.00', '-16.7', 'down', 'money'), revenue: fig('101250.00', '0.00', null, 'up', 'money'), roi: fig('305.0', null, null, null, 'percent'), budget: '180000.00', budgetUsed: fig('13.9', null, null, null, 'percent') },
    { currency: 'AED', spend: fig('500.00', '0.00', null, 'up', 'money'), costPerLead: fig(null, null, null, null, 'money'), revenue: fig('0.00', '0.00', '0.0', 'flat', 'money'), roi: fig(null, null, null, null, 'percent'), budget: null, budgetUsed: fig(null, null, null, null, 'percent') },
  ],
  cached: false,
  tookMs: 12,
};

const report: WeeklyReport = {
  id: 'r1',
  from: '2026-11-23',
  to: '2026-11-29',
  trigger: 'schedule',
  status: 'ready',
  outcomeCode: null,
  language: 'en',
  languages: ['en'],
  confidence: '0.82',
  emailed: 2,
  sample: false,
  createdAt: '2026-11-30T03:00:00.000Z',
  onBehalfOf: 'Priya Owner',
  shownLanguage: 'en',
  inboxRequestId: null,
  texts: {
    summary: 'Leads went up by 200 %.',
    changes: ['Leads: 12 (4 the week before)'],
    best: ['Diwali offer: 3 SQLs'],
    worst: [],
    anomalies: ['Email opens fell'],
    actions: [
      { title: 'Move budget to Diwali offer', why: 'Best cost per lead', link: 'analytics' },
      { title: 'Follow up the MQLs', why: 'Six are waiting', link: 'leads' },
      { title: 'Check the email subject', why: 'Opens fell', link: 'campaigns' },
    ],
    reasons: ['Based on totals only'],
  },
};
const overview: ReportsOverview = {
  settings: { enabled: true, weekday: 1, hour: 8, language: 'en', updatedBy: null, updatedAt: null },
  timeZone: 'Asia/Kolkata',
  subscribed: true,
  canEditSettings: true,
  canRunNow: true,
  items: [
    { ...report, texts: undefined, shownLanguage: undefined, inboxRequestId: undefined } as unknown as WeeklyReport,
    { ...report, id: 'r0', from: '2026-11-16', to: '2026-11-22', status: 'skipped', outcomeCode: 'agent_off', trigger: 'manual', emailed: 0 },
  ],
};

describe('Home figures, dashboards and the weekly report (M10-01, M10-05)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    push.mockReset();
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('Home: each figure with its change and a link to its report; one money strip per currency', () => {
    renderIn('en', <HomeFiguresCard first={figures} grouping="lakh" />);
    expect(screen.getByText(en('home.figures.changePercent.up', { value: '200.0' }))).toBeTruthy();
    expect(screen.getByText(en('home.figures.changePoints.down', { value: '10.0' }))).toBeTruthy();
    const leadsLink = screen.getByRole('link', { name: en('home.figures.openReport', { figure: en('home.figure.leads') }) });
    expect(leadsLink.getAttribute('href')).toBe('/analytics/funnel');
    expect(screen.getAllByRole('link', { name: en('home.figures.openReport', { figure: en('home.figure.budgetUsed') }) }).map((link) => link.getAttribute('href'))).toEqual(['/budget', '/budget']);
    expect(screen.getByText(en('home.figures.amountsInCompany', { currency: 'INR' }))).toBeTruthy();
    expect(screen.getByText(en('home.figures.amountsIn', { currency: 'AED' }))).toBeTruthy();
    expect(screen.getByText(en('home.figures.compared', { from: '\u20662026-10-05\u2069', to: '\u20662026-11-03\u2069', zone: '\u2066Asia/Kolkata\u2069' }))).toBeTruthy();
  });

  it('Home: no money without budget:view, an empty state for a new company, Arabic, Refresh skips the cache', async () => {
    const { unmount } = renderIn('ar', <HomeFiguresCard first={{ ...figures, moneyVisible: false, money: [] }} grouping="international" />);
    expect(screen.getByText(ar('home.figures.noMoney'))).toBeTruthy();
    expect(screen.queryByText(ar('home.figure.spend'))).toBeNull();
    expect(screen.getByText(ar('home.figures.title'))).toBeTruthy();
    unmount();
    renderIn('en', <HomeFiguresCard first={{ ...figures, empty: true }} grouping="lakh" />);
    expect(screen.getByText(en('home.figures.emptyTitle'))).toBeTruthy();
    expect(screen.getByRole('link', { name: en('home.figures.emptyAction') }).getAttribute('href')).toBe('/campaigns/new');
    fetchMock.mockResolvedValueOnce(answer(200, figures));
    fireEvent.click(screen.getByRole('button', { name: en('home.figures.refresh') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]![0])).toContain('refresh=1');
    await waitFor(() => expect(screen.queryByText(en('home.figures.emptyTitle'))).toBeNull());
  });

  it('Dashboards: a read-only shared one shows its widgets; a new one is saved with its widgets', async () => {
    const list: DashboardList = {
      items: [{ id: 'd1', name: 'Weekly overview', widgets: [{ id: 'w1', type: 'figures', size: 'wide' }, { id: 'w2', type: 'reach', size: 'wide' }], shared: true, sample: false, owner: { id: 'u1', name: 'Priya Owner' }, mine: false, canEdit: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', updatedBy: null }],
      widgetTypes: ['figures', 'money', 'reach', 'spend_revenue', 'top_campaigns', 'funnel', 'attribution'],
      maxWidgets: 12,
      canCreate: true,
      canShare: false,
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/v1/analytics/home')) return answer(200, figures);
      if (init?.method === 'POST') return answer(201, { ...list.items[0], id: 'd2', name: JSON.parse(String(init.body)).name, mine: true, canEdit: true, shared: false });
      return answer(200, list);
    });
    renderIn('en', <DashboardsPage first={list} figures={figures} grouping="lakh" />);
    expect(screen.getAllByText(en('dash.sharedBy', { name: 'Priya Owner' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: en('dash.edit') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en('dash.new') }));
    fireEvent.change(screen.getByLabelText(en('dash.name')), { target: { value: 'My view' } });
    expect(screen.getByText(en('dash.shareNotAllowed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('dash.save') }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    const body = JSON.parse(String((post[1] as RequestInit).body));
    expect(body).toMatchObject({ name: 'My view', shared: false });
    expect(body.widgets.length).toBeGreaterThan(0);
  });

  it('Weekly reports: schedule, subscription and the list with the reason a run was skipped', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { subscribed: false }));
    renderIn('en', <WeeklyReportsPage first={overview} />);
    expect(screen.getByText(en('report.scheduleHelp', { zone: 'Asia/Kolkata' }))).toBeTruthy();
    expect(screen.getByText(en('report.outcome.agentOff'))).toBeTruthy();
    expect(screen.getAllByRole('link', { name: en('report.open') })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: en('report.unsubscribe') }));
    await waitFor(() => expect(screen.getByRole('button', { name: en('report.subscribe') })).toBeTruthy());
    expect(JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body))).toEqual({ subscribed: false });
  });

  it('Weekly reports: Viewer sees the schedule read-only and no Run now', () => {
    renderIn('en', <WeeklyReportsPage first={{ ...overview, canEditSettings: false, canRunNow: false }} />);
    expect(screen.queryByRole('button', { name: en('report.runNow') })).toBeNull();
    expect(screen.getByText(en('report.settingsReadOnly'))).toBeTruthy();
  });

  it('A report: the AI chip with confidence and reasons, three draft actions with links, Arabic page', () => {
    const { unmount } = renderIn('en', <WeeklyReportPage report={report} />);
    expect(screen.getByText('Leads went up by 200 %.')).toBeTruthy();
    expect(screen.getByText(en('report.draftsOnly'))).toBeTruthy();
    expect(screen.getByRole('link', { name: en('report.link.leads') }).getAttribute('href')).toBe('/leads');
    expect(screen.getByText(en('report.nothing'))).toBeTruthy();
    unmount();
    renderIn('ar', <WeeklyReportPage report={report} />);
    expect(screen.getByText(ar('report.actions'))).toBeTruthy();
    expect(screen.getByText(/الإنجليزية/)).toBeTruthy();
  });
});
