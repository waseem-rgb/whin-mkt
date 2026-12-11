// @vitest-environment jsdom
// M25: the Ask your data screens in English and Arabic.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AnomalyList, BriefingState, MetricCatalogue, Question, ReportList, WhyResult } from '@/lib/insights';
import { WhinUiProviders } from '../whin-ui-providers';
import { AlertsPage } from './alerts';
import { AskPage } from './ask';
import { BriefingPage } from './briefing';
import { InsightWidgetView } from './insight-widget';
import { ReportsPage } from './reports';
import { MetricsPage } from './metrics';
import { WhyButton } from './why';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/insights' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = (key: string): string => (MESSAGES.en as Record<string, string>)[key] ?? key;
const ar = (key: string): string => (MESSAGES.ar as Record<string, string>)[key] ?? key;

const catalogue: MetricCatalogue = {
  companyCurrency: 'INR',
  canEditWords: true,
  moneyVisible: true,
  benchmark: null,
  metrics: [
    { key: 'leads', name: 'Leads', meaning: 'Leads created in the period.', formula: 'Count of leads', unit: 'count', money: false, currency: 'none', visible: true, dimensions: ['source', 'day'], filters: [], views: ['leads'], sql: 'WITH a AS (SELECT 1)', builtInWords: ['leads', 'enquiries'], companyWords: [{ id: 'w1', metric: 'leads', word: 'walk-ins', createdBy: 'Owner', createdAt: '2026-12-11T00:00:00Z' }] },
    { key: 'spend', name: 'Spend', meaning: 'Actual spend.', formula: 'Sum of spend', unit: 'money', money: true, currency: 'row', visible: true, dimensions: ['campaign'], filters: [], views: ['spend'], sql: 'WITH a AS (SELECT 2)', builtInWords: ['spend'], companyWords: [] },
  ],
};

describe('M25-02 Metrics page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists every definition with its formula, ways to split, words and SQL; money says per currency', () => {
    renderIn('en', <MetricsPage first={catalogue} />);
    expect(screen.getByRole('heading', { name: 'Leads' })).toBeTruthy();
    expect(screen.getByText('Count of leads')).toBeTruthy();
    expect(screen.getByText(`${en('insights.dim.source')} · ${en('insights.dim.day')}`)).toBeTruthy();
    expect(screen.getByText('walk-ins')).toBeTruthy();
    expect(screen.getByText(en('insights.metrics.perCurrency'))).toBeTruthy();
    expect(screen.getByText('WITH a AS (SELECT 1)')).toBeTruthy();
  });

  it('M25-08 shows the latest benchmark score and its date, or that it has not run', () => {
    const run = { score: '0.985', right: 65, total: 66, unsafeRefused: 10, unsafeTotal: 10, mode: 'fake' as const, passed: true, runAt: '2026-12-11T04:00:00Z' };
    const { unmount } = renderIn('en', <MetricsPage first={{ ...catalogue, benchmark: run }} />);
    expect(screen.getByText(en('insights.benchmark.passed'))).toBeTruthy();
    expect(screen.getByText(/98\.5% right \(65 of 66/)).toBeTruthy();
    expect(screen.getByText(en('insights.benchmark.fake').replace('{date}', '2026-12-11'))).toBeTruthy();
    unmount();
    renderIn('en', <MetricsPage first={catalogue} />);
    expect(screen.getByText(en('insights.benchmark.none'))).toBeTruthy();
  });

  it('adds and removes a company word', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(201, { id: 'w2', metric: 'leads', word: 'footfall' });
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return answer(200, catalogue);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MetricsPage first={catalogue} />);
    fireEvent.change(screen.getByLabelText(en('insights.metrics.word')), { target: { value: 'footfall' } });
    fireEvent.click(screen.getByRole('button', { name: en('insights.metrics.add') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/metrics/words', expect.objectContaining({ method: 'POST' })));
    fireEvent.click(screen.getByRole('button', { name: en('insights.metrics.remove').replace('{word}', 'walk-ins') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/metrics/words/w1', expect.objectContaining({ method: 'DELETE' })));
  });

  it('Arabic: the page reads in Arabic; no add form without company:edit', () => {
    renderIn('ar', <MetricsPage first={{ ...catalogue, canEditWords: false }} />);
    expect(screen.getByRole('heading', { name: ar('insights.title') })).toBeTruthy();
    expect(screen.queryByText(ar('insights.metrics.addTitle'))).toBeNull();
  });
});

const asked: Question = {
  id: 'q1',
  conversationId: 'c1',
  question: 'Leads by source last month',
  language: 'en',
  status: 'answered',
  kind: 'plan',
  plan: { metric: 'leads', groupBy: 'source' },
  answer: {
    text: 'Leads last month by source: form is highest with 2, out of 2.',
    figures: [],
    chart: { type: 'bar', label: 'Leads · source', categories: [{ id: 'form|', label: 'form' }, { id: 'ads|', label: 'ads' }], series: [{ id: 'now', label: 'last month', tone: 'brand', points: [{ level: '100.00', valueText: '2' }, { level: '50.00', valueText: '1' }] }], highText: '2.00', lowText: '0', tableLabel: 'source' },
    table: { columns: [{ key: 'key', label: 'source', numeric: false }, { key: 'value', label: 'Leads', numeric: true }], rows: [{ key: 'form', value: '2' }, { key: 'ads', value: '1' }] },
    truncated: false,
  },
  working: { kind: 'plan', sql: 'WITH a AS (SELECT key FROM insights.leads t)', views: ['leads'], role: 'whinmkt_insights', timeoutMs: 5000, rowLimit: 1000, costLimit: 2000000, ms: 3, rows: 2, range: { from: '2026-11-01', to: '2026-11-30' }, reading: 'Leads last month (2026-11-01 – 2026-11-30), by source.', confidence: 0.9 },
  errorCode: null,
  createdAt: '2026-12-11T00:00:00Z',
};

describe('M25-01 Ask page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks a question and shows the answer, its table and the working; history is listed', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(200, asked);
      return answer(200, { items: [{ id: 'c1', title: asked.question, updatedAt: asked.createdAt, questions: 1 }] });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AskPage conversations={[]} first={null} canPin />);
    expect(screen.getByText(en('insights.ask.noHistory'))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(en('insights.ask.question')), { target: { value: asked.question } });
    fireEvent.click(screen.getByRole('button', { name: en('insights.ask.send') }));
    await waitFor(() => expect(screen.getByText(asked.answer.text)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/ask', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByRole('columnheader', { name: 'Leads' })).toBeTruthy();
    expect(screen.getByText(en('insights.ask.working'))).toBeTruthy();
    expect(screen.getByText('WITH a AS (SELECT key FROM insights.leads t)')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: en('insights.ask.delete').replace('{title}', asked.question) })).toBeTruthy());
  });

  it('fix round 1: how the question was read carries the AI chip with its confidence and why', () => {
    const { unmount } = renderIn('en', <AskPage conversations={[]} first={{ id: 'c1', title: asked.question, questions: [asked] }} canPin={false} />);
    const chip = screen.getByRole('region', { name: en('insights.ask.reading.title') });
    expect(chip.textContent).toContain(asked.working!.reading!);
    expect(chip.textContent).toContain(en('copilot.chip.level.high'));
    fireEvent.click(within(chip).getByRole('button', { name: new RegExp(en('copilot.chip.why').replace('?', '\\?')) }));
    expect(screen.getByText(en('insights.ask.reading.planReason'))).toBeTruthy();
    unmount();
    // AI-written SQL: the AI's own explanation, low confidence, in Arabic.
    const sql: Question = { ...asked, language: 'ar', kind: 'sql', plan: null, working: { ...asked.working!, kind: 'sql', reading: undefined, explanation: 'كل الحملات مع ميزانياتها.', confidence: 0.5 } };
    renderIn('ar', <AskPage conversations={[]} first={{ id: 'c1', title: sql.question, questions: [sql] }} canPin={false} />);
    const arChip = screen.getByRole('region', { name: ar('insights.ask.reading.title') });
    expect(arChip.textContent).toContain('كل الحملات مع ميزانياتها.');
    expect(arChip.textContent).toContain(ar('copilot.chip.level.low'));
  });

  it('Arabic: the page and the examples are in Arabic', () => {
    renderIn('ar', <AskPage conversations={[]} first={null} canPin />);
    expect(screen.getByText(ar('insights.ask.example1'))).toBeTruthy();
    expect(screen.getByRole('button', { name: ar('insights.ask.send') })).toBeTruthy();
  });
});

describe('M25-04 Save to dashboard and the dashboard widget', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pins an answered question to one of my dashboards', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/pin')) return answer(200, { dashboardId: 'd1', dashboardName: 'My numbers', widget: {} });
      if (init?.method === 'POST') return answer(200, asked);
      if (url.includes('/analytics/dashboards')) return answer(200, { items: [{ id: 'd1', name: 'My numbers', canEdit: true }, { id: 'd2', name: 'Shared by someone', canEdit: false }], widgetTypes: [], maxWidgets: 12, canCreate: true, canShare: true });
      return answer(200, { items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AskPage conversations={[]} first={{ id: 'c1', title: asked.question, questions: [asked] }} canPin />);
    fireEvent.click(screen.getByRole('button', { name: en('insights.pin.open') }));
    await waitFor(() => expect(screen.getByLabelText(en('insights.pin.dashboard'))).toBeTruthy());
    expect(screen.queryByRole('option', { name: 'Shared by someone' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en('insights.pin.save') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/questions/q1/pin', expect.objectContaining({ method: 'POST' })));
  });

  it('a pinned question is answered again when the dashboard opens, in the reader\'s language', async () => {
    const fetchMock = vi.fn(async () => answer(200, { answer: asked.answer, working: asked.working }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <InsightWidgetView widget={{ id: 'q1', type: 'insight', size: 'wide', title: asked.question, plan: { metric: 'leads' } }} />);
    await waitFor(() => expect(screen.getByText(asked.answer.text)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/answer', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByText(ar('insights.widget.ask'))).toBeTruthy();
  });
});

const reportList: ReportList = {
  canManage: true,
  channels: ['in_app', 'email', 'slack', 'whatsapp'],
  members: [{ id: 'u1', name: 'Asha Owner', role: 'owner' }],
  items: [
    {
      id: 'r1',
      name: 'Monday numbers',
      questions: [{ question: 'Leads last week', metric: 'leads' }],
      frequency: 'weekly',
      weekday: 1,
      monthDay: null,
      hour: 8,
      language: 'en',
      channels: ['in_app', 'slack'],
      recipients: [{ id: 'u1', name: 'Asha Owner' }],
      status: 'active',
      lastRunAt: null,
      createdBy: 'Asha Owner',
      updatedAt: '2026-12-11T00:00:00Z',
      deliveries: [{ id: 'd1', recipient: 'Asha Owner', channel: 'slack', status: 'practice', detail: null, at: '2026-12-11T08:00:00Z' }],
    },
  ],
  mine: [{ id: 'd2', reportId: 'r1', name: 'Monday numbers', language: 'en', sections: [{ question: 'Leads last week', status: 'answered', answer: asked.answer }], at: '2026-12-11T08:00:00Z' }],
};

describe('M25-05 Reports page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists scheduled reports with their schedule and delivery log, and my own copies', () => {
    renderIn('en', <ReportsPage first={reportList} />);
    expect(screen.getAllByText('Monday numbers').length).toBe(2);
    expect(screen.getByText(en('insights.reports.delivery.practice'))).toBeTruthy();
    expect(screen.getByText(asked.answer.text)).toBeTruthy();
  });

  it('Run now posts to the report; a new report asks for its questions', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith('/run') ? answer(200, { runId: 'x', deliveries: [] }) : answer(200, reportList)));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <ReportsPage first={reportList} />);
    fireEvent.click(screen.getByRole('button', { name: ar('insights.reports.runNow') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/reports/r1/run', expect.objectContaining({ method: 'POST' })));
    fireEvent.click(screen.getByRole('button', { name: ar('insights.reports.new') }));
    expect(screen.getByLabelText(ar('insights.reports.question').replace('{n}', '1'))).toBeTruthy();
  });
});

const alerts: AnomalyList = {
  settings: { enabled: true, sensitivity: 'normal' },
  canEdit: true,
  visible: true,
  items: [{ id: 'a1', metric: 'leads', metricName: 'Leads', money: false, currency: null, day: '2026-12-10', valueText: '20', expectedText: '0 – 6', medianText: '3', score: '17.00', direction: 'up', text: 'Leads on 2026-12-10: 20, usually 0 – 6 (higher than usual).', status: 'open', dismissedBy: null, dismissedAt: null, plan: { metric: 'leads' } }],
};

describe('M25-07 Alerts page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows each alert with its range and direction; dismiss and settings call the API', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/dismiss')) return answer(200, { ...alerts.items[0], status: 'dismissed' });
      if (init?.method === 'PUT') return answer(200, { enabled: true, sensitivity: 'high' });
      return answer(200, alerts);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AlertsPage first={alerts} />);
    expect(screen.getByText(alerts.items[0]!.text)).toBeTruthy();
    expect(screen.getByText('0 – 6')).toBeTruthy();
    expect(screen.getByText(en('insights.alerts.up'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('insights.alerts.dismiss') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/anomalies/a1/dismiss', expect.objectContaining({ method: 'POST' })));
  });

  it('Agency: alerts cover the whole company, so none are shown (Arabic)', () => {
    renderIn('ar', <AlertsPage first={{ ...alerts, canEdit: false, visible: false, items: [] }} />);
    expect(screen.getByText(ar('insights.alerts.notVisible'))).toBeTruthy();
    expect(screen.queryByText(ar('insights.alerts.settings'))).toBeNull();
  });
});

const briefingState: BriefingState = {
  settings: { enabled: false, hour: 8, channels: ['in_app'] },
  channels: ['in_app', 'email', 'slack', 'whatsapp'],
  briefing: {
    id: 'b1',
    day: '2026-12-11',
    language: 'en',
    summary: 'Yesterday: Leads 12 (+50.0%). Nothing waits for you.',
    ai: true,
    confidence: '0.80',
    reasons: ['Written from yesterday\'s figures against the day before.'],
    figures: [{ metric: 'leads', label: 'Leads', valueText: '12', previousText: '8', change: '+50.0%', direction: 'up' }],
    anomalies: [],
    approvals: [{ id: 'r1', title: 'Send Diwali email', typeName: 'Email send', notice: false, requestedBy: 'Asha' }],
    at: '2026-12-11T08:00:00Z',
  },
};

describe('M25-06 Briefing page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the summary with the AI chip, the figures, and approves through the Inbox', async () => {
    const fetchMock = vi.fn(async () => answer(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <BriefingPage first={briefingState} />);
    expect(screen.getByText(briefingState.briefing!.summary)).toBeTruthy();
    expect(screen.getByText(en('insights.briefing.aiTitle'))).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('insights.briefing.approve') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/inbox/r1/approve', expect.objectContaining({ method: 'POST' })));
  });

  it('switching the briefing on saves my settings (Arabic)', async () => {
    const fetchMock = vi.fn(async () => answer(200, { enabled: true, hour: 8, channels: ['in_app'] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <BriefingPage first={{ ...briefingState, briefing: null }} />);
    expect(screen.getByText(ar('insights.briefing.none'))).toBeTruthy();
    fireEvent.click(screen.getByLabelText(ar('insights.briefing.enabled')));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/briefing/settings', expect.objectContaining({ method: 'PUT' })));
  });
});

describe('M25-09 Why did this happen?', () => {
  afterEach(() => vi.unstubAllGlobals());
  const drivers = [{ dimension: 'campaign', dimensionName: 'Campaign', key: 'c1', label: 'Spring sale', nowText: '3', beforeText: '0', contributionText: '+3', direction: 'up' as const, share: '150.0%' }];
  const why: WhyResult = {
    metric: 'leads',
    metricName: 'Leads',
    range: { from: '2023-03-01', to: '2023-03-31' },
    previousRange: { from: '2023-01-29', to: '2023-02-28' },
    total: { nowText: '4', beforeText: '2', change: '+100.0%', direction: 'up', currency: null },
    drivers,
    byDimension: [{ dimension: 'campaign', dimensionName: 'Campaign', rows: drivers }],
    summary: 'Leads went from 2 to 4 (+100.0%). The biggest contributors: Spring sale (campaign) +3.',
    ai: true,
    confidence: '0.80',
    reasons: ['Compared with the period just before, of the same length.'],
  };

  it('asks for the drivers of the plan and shows the explanation with the driver table', async () => {
    const fetchMock = vi.fn(async () => answer(200, why));
    vi.stubGlobal('fetch', fetchMock);
    const plan = { metric: 'leads', period: { code: 'this_month' }, groupBy: null, compare: false, filters: {}, top: null };
    renderIn('en', <WhyButton plan={plan} />);
    fireEvent.click(screen.getByRole('button', { name: en('insights.why.button') }));
    await waitFor(() => expect(screen.getByText(why.summary)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/why', expect.objectContaining({ method: 'POST', body: JSON.stringify({ plan }) }));
    expect(screen.getByText('Spring sale')).toBeTruthy();
    expect(screen.getByText('150.0%')).toBeTruthy();
    expect(screen.getByText(en('insights.why.col.contribution'))).toBeTruthy();
  });

  it('shows the problem when the reader may not see the figure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(403, { error: { code: 'insights_money_hidden', message: 'Money figures need the right to see budgets.' } })));
    renderIn('ar', <WhyButton plan={{ metric: 'spend' }} />);
    fireEvent.click(screen.getByRole('button', { name: ar('insights.why.button') }));
    await waitFor(() => expect(screen.getByText('Money figures need the right to see budgets.')).toBeTruthy());
  });
});
