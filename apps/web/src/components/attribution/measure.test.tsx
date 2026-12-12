// @vitest-environment jsdom
// M28 Analytics › Measure: the mix model tab (results with ranges, thin data, a run, no access) in
// English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { CfoPreview, CfoReport, CostsReport, LiftList, OfflineList, OfflineUpload, LiftResults, MmmOverview, MmmRun, OpportunityList, PipelineReport, SimForecast, SimOverview } from '@/lib/attribution';
import { WhinUiProviders } from '../whin-ui-providers';
import { MeasureHome } from './measure-home';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/analytics/measure' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const props = { canMoney: true, allBrands: true, grouping: 'international' as const, timeZone: 'Asia/Kolkata' };

const doneRun: MmmRun = {
  id: 'r1',
  source: 'practice',
  trigger: 'manual',
  status: 'done',
  currency: 'INR',
  requestedBy: 'Asha Rao',
  createdAt: '2026-12-01T10:00:00Z',
  startedAt: '2026-12-01T10:00:01Z',
  finishedAt: '2026-12-01T10:00:05Z',
  missing: [],
  error: null,
  result: {
    weeks: 104,
    from: '2024-12-02',
    to: '2026-11-23',
    revenue: 5_000_000,
    baseline: { mean: 2_000_000, low: 1_800_000, high: 2_200_000 },
    channels: [
      { key: 'email', decay: 0.3, half: 20_000, spend: 400_000, contribution: { mean: 1_228_000, low: 1_108_000, high: 1_356_000 }, roi: { mean: 3.07, low: 2.77, high: 3.39 }, share: 0.25, weeklyMean: 3800, weeklyMax: 6000, curve: [{ spend: 0, mean: 0, low: 0, high: 0 }] },
      { key: 'ads_google', decay: 0.5, half: 30_000, spend: 900_000, contribution: { mean: 1_629_000, low: 1_548_000, high: 1_716_000 }, roi: { mean: 1.81, low: 1.72, high: 1.91 }, share: 0.33, weeklyMean: 8600, weeklyMax: 12000, curve: [{ spend: 0, mean: 0, low: 0, high: 0 }] },
    ],
    fit: { r2: 0.95, holdoutMape: 0.02 },
    actual: [100, 120, 110],
    fitted: [102, 118, 111],
  },
};

afterEach(() => vi.unstubAllGlobals());

describe('Analytics › Measure › Mix model (M28-02)', () => {
  it('shows each channel with its 90% range and the fit, and starts a practice run', async () => {
    const overview: MmmOverview = { currency: 'INR', canRun: true, runs: [doneRun], latest: { company: null, practice: doneRun } };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => (init?.method === 'POST' ? answer(202, { ...doneRun, id: 'r2', status: 'queued', result: undefined }) : answer(200, overview)));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} />);
    expect(await screen.findByText('No finished run yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Practice data' }));
    expect(await screen.findByText('What each channel adds')).toBeTruthy();
    expect(screen.getAllByText('Email').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Google Ads').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/3\.07.*2\.77.*3\.39/).length).toBeGreaterThan(0);
    // The ranges say what they leave out (carry-over and saturation are fixed).
    expect(screen.getByText(/not how long it carries over or where it saturates/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try with practice data' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/v1/attribution/mmm/runs') && (init as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ source: 'practice' });
  });

  it('explains thin data in Arabic', async () => {
    const thin: MmmRun = { ...doneRun, id: 'r3', source: 'company', status: 'not_enough_data', result: null, missing: [{ what: 'weeks', have: 6, need: 26 }] };
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { currency: 'AED', canRun: false, runs: [thin], latest: { company: thin, practice: null } })));
    renderIn('ar', <MeasureHome {...props} />);
    expect(await screen.findByText(MESSAGES.ar['attribution.mix.notEnough'])).toBeTruthy();
    expect(screen.getByText(MESSAGES.ar['attribution.mix.missing.weeks'].replace('{have}', '6').replace('{need}', '26'))).toBeTruthy();
    // No run buttons for someone who may only read.
    expect(screen.queryByRole('button', { name: MESSAGES.ar['attribution.mix.runCompany'] })).toBeNull();
  });

  it('tells a brand-limited person why the mix model is not for them, without calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} allBrands={false} />);
    expect(screen.getByText('The mix model needs budget access for every brand')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const band = (mean: number) => ({ mean, low: mean * 0.9, high: mean * 1.1 });
const sim: SimOverview = {
  source: 'practice',
  status: 'ready',
  canSave: true,
  run: { id: 'r1', finishedAt: '2026-12-01T10:00:05Z', from: '2024-12-02', to: '2026-11-23', weeks: 104 },
  currency: 'INR',
  stretch: 1.5,
  channels: [
    { key: 'email', weeklyMean: 4000, weeklyMax: 6000, limit: 9000 },
    { key: 'paid_search', weeklyMean: 9000, weeklyMax: 12000, limit: 18000 },
  ],
  baseline: band(20000),
  current: { budget: { email: 4000, paid_search: 9000 }, total: 13000, expected: { total: band(30000), perChannel: [{ key: 'email', ...band(12000) }, { key: 'paid_search', ...band(18000) }] }, vsCurrent: { mean: 0, low: 0, high: 0 }, roi: { mean: 2.31, low: 2.1, high: 2.5 } },
  best: { budget: { email: 6000, paid_search: 7000 }, total: 13000, expected: { total: band(33000), perChannel: [{ key: 'email', ...band(16000) }, { key: 'paid_search', ...band(17000) }] }, vsCurrent: { mean: 3000, low: 1200, high: 4800 }, roi: { mean: 2.54, low: 2.3, high: 2.8 } },
  scenarios: [],
};

describe('Analytics › Measure › Budget simulator (M28-08)', () => {
  it('forecasts a typed budget, flags amounts beyond the data and saves it as a scenario', async () => {
    const forecast: SimForecast = { runId: 'r1', currency: 'INR', budget: { email: 20000, paid_search: 9000 }, total: 29000, expected: { total: band(35000), perChannel: [{ key: 'email', ...band(17000) }, { key: 'paid_search', ...band(18000) }] }, vsCurrent: { mean: 5000, low: -400, high: 9800 }, roi: { mean: 1.21, low: 1.05, high: 1.37 }, beyond: ['email'], best: (sim as Extract<SimOverview, { status: 'ready' }>).best };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/forecast')) return answer(200, forecast);
      if (String(url).endsWith('/scenarios')) return answer(201, { id: 's1', name: 'More email', runId: 'r1', source: 'practice', currency: 'INR', budget: forecast.budget, weeklyTotal: 29000, expected: forecast.expected, createdBy: 'Asha Rao', createdAt: '2026-12-02T10:00:00Z', current: true });
      return init?.method && init.method !== 'GET' ? answer(404, {}) : answer(200, sim);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} initialTab="simulator" />);
    const email = await screen.findByLabelText('Email');
    expect((email as HTMLInputElement).value).toBe('4000');
    fireEvent.change(email, { target: { value: '20000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forecast' }));
    expect(await screen.findByText(/Beyond what the data has seen/)).toBeTruthy();
    // Change vs the current split and the return per 1 spent, each with its 90% range.
    expect(screen.getByText(/Change a week against the current split/)).toBeTruthy();
    expect(screen.getByText(/\+₹5,000 \(−₹400 – \+₹9,800\)|\+.*5,000.*−.*400.*\+.*9,800/)).toBeTruthy();
    expect(screen.getByText('1.21× (1.05× – 1.37×)')).toBeTruthy();
    const post = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/forecast'))!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ source: 'practice', budget: { email: 20000, paid_search: 9000 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as scenario' }));
    fireEvent.change(await screen.findByLabelText('Scenario name'), { target: { value: 'More email' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save as scenario' }).at(-1)!);
    expect((await screen.findAllByText('More email')).length).toBeGreaterThan(0);
    expect(screen.getByText('Saved scenarios')).toBeTruthy();
  });

  it('points to the mix model when there is none yet (Hindi)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { source: 'practice', status: 'no_model', canSave: false, scenarios: [] })));
    renderIn('hi', <MeasureHome {...props} initialTab="simulator" />);
    expect(await screen.findByText(MESSAGES.hi['attribution.sim.noModel'])).toBeTruthy();
  });
});

const liftTest = {
  id: 'l1',
  brandId: 'b1',
  name: 'Diwali holdout',
  kind: 'audience' as const,
  metric: 'purchases' as const,
  status: 'running' as const,
  holdoutPct: 20,
  sourceId: 's1',
  sourceName: 'VIP list',
  treatmentListId: 't1',
  holdoutListId: 'h1',
  testCities: [],
  controlCities: [],
  preDays: 28,
  startedAt: '2026-12-01T10:00:00Z',
  endedAt: null,
  createdBy: 'Asha Rao',
  createdAt: '2026-12-01T09:00:00Z',
  canEdit: true,
};
const liftList: LiftList = { items: [liftTest], canEdit: true, options: { brands: [{ id: 'b1', name: 'Lotus Home' }], audiences: [{ id: 's1', name: 'VIP list', kind: 'list', brandId: 'b1', members: 1200 }], cities: [{ city: 'Pune', people: 300 }] } };

describe('Analytics › Measure › Lift tests (M28-03)', () => {
  it('lists the tests and shows a proven lift with its 95% range', async () => {
    const results: LiftResults = {
      test: liftTest,
      status: 'measured',
      from: '2026-12-01T10:00:00Z',
      to: '2026-12-11T10:00:00Z',
      currency: 'INR',
      moneyVisible: true,
      audience: {
        verdict: 'proven',
        missing: [],
        difference: { estimate: 0.15, low: 0.11, high: 0.19 },
        relative: { estimate: 3, low: 2.2, high: 3.8 },
        extraConverters: { estimate: 144, low: 105, high: 182 },
        treatment: { people: 960, converters: 192, rate: 0.2, revenue: 192000, revenuePerPerson: 200 },
        holdout: { people: 240, converters: 12, rate: 0.05, revenue: 12000, revenuePerPerson: 50 },
      },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/results') ? answer(200, results) : answer(200, liftList))));
    renderIn('en', <MeasureHome {...props} initialTab="lift" />);
    expect((await screen.findAllByText('Diwali holdout')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('VIP list, 20% held out').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByText('Diwali holdout')[0]!);
    expect(await screen.findByText('Lift proven')).toBeTruthy();
    expect(screen.getByText(/Difference: 15\.0% points \(95% range 11\.0% to 19\.0%\)/)).toBeTruthy();
  });

  it('shows the field problems of a new geo test in Arabic', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? answer(400, { error: { code: 'validation_failed', message: 'x', fields: [{ field: 'controlCities', code: 'lift_cities_overlap', message: 'لا يمكن أن تكون المدينة مدينة اختبار ومدينة مقارنة معاً.' }] } }) : answer(200, { ...liftList, items: [] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <MeasureHome {...props} initialTab="lift" />);
    fireEvent.click(await screen.findByRole('button', { name: MESSAGES.ar['attribution.lift.new'] }));
    fireEvent.change(screen.getByLabelText(MESSAGES.ar['attribution.lift.col.kind']), { target: { value: 'geo' } });
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.ar['attribution.lift.save'] }));
    expect(await screen.findByText('لا يمكن أن تكون المدينة مدينة اختبار ومدينة مقارنة معاً.')).toBeTruthy();
  });
});

const sum = (count: number, open: number, won: number, openAmount: string, wonAmount: string) => ({ count, open, won, lost: count - open - won, openAmount, wonAmount, winRate: won + (count - open - won) ? ((won / (count - open)) * 100).toFixed(1) : null });
const pipeline: PipelineReport = {
  from: '2026-06-15',
  to: '2026-12-12',
  currency: 'INR',
  moneyVisible: true,
  influenceDays: 90,
  totals: sum(2, 1, 1, '500000.00', '250000.00'),
  accounts: [{ accountId: 'a1', accountName: 'Acme Industries', ...sum(2, 1, 1, '500000.00', '250000.00') }],
  campaigns: [{ campaignId: 'c1', campaignName: 'Webinar series', sourced: sum(1, 1, 0, '500000.00', '0.00'), influenced: sum(2, 1, 1, '500000.00', '250000.00') }],
};
const opportunities: OpportunityList = {
  items: [{ id: 'o1', name: 'Acme rollout', outcome: 'open', stage: 'proposal', amount: '500000.00', currency: 'INR', origin: 'hand', brandId: 'b1', brandName: 'Lotus Home', leadId: 'l1', leadTitle: 'Enquiry', contactId: 'p1', contactName: 'Meera Iyer', accountId: 'a1', accountName: 'Acme Industries', openedAt: '2026-12-01T10:00:00Z', closedAt: null, createdBy: 'Asha Rao', updatedAt: '2026-12-01T10:00:00Z' }],
  currency: 'INR',
  crmConnected: false,
  canEdit: true,
  canSync: true,
  moneyVisible: true,
  options: { leads: [{ id: 'l1', title: 'Enquiry', contactName: 'Meera Iyer', stage: 'sql' }], accounts: [{ id: 'a1', name: 'Acme Industries' }] },
};

describe('Analytics › Measure › B2B pipeline (M28-04)', () => {
  it('shows the pipeline by account and campaign, and adds an opportunity from a lead', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(201, { ...opportunities.items[0], id: 'o2', name: 'Second deal' });
      return String(url).includes('/pipeline') ? answer(200, pipeline) : answer(200, opportunities);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} initialTab="pipeline" />);
    expect((await screen.findAllByText('Acme Industries')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Webinar series').length).toBeGreaterThan(0);
    // Not linked to WHIN-CRM: no "Get deals" button, and the page says so.
    expect(screen.queryByRole('button', { name: 'Get deals from WHIN-CRM' })).toBeNull();
    expect(screen.getByText(/WHIN-CRM is not linked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add opportunity' }));
    fireEvent.change(await screen.findByLabelText('Opportunity'), { target: { value: 'Second deal' } });
    fireEvent.change(screen.getByLabelText('Lead'), { target: { value: 'l1' } });
    fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '120000' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add opportunity' }).at(-1)!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ name: 'Second deal', leadId: 'l1', accountId: null, amount: '120000', stage: null });
  });
});

const reasonsNone = { cpl: null, cac: null, roas: null, payback: null };
const costs: CostsReport = {
  from: '2026-09-14',
  to: '2026-12-12',
  currency: 'INR',
  brandId: null,
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  grossMarginPct: null,
  paybackBasis: 'revenue',
  paybackValueMonths: 12,
  canEditMargin: true,
  rows: [
    { key: 'email', spend: '1000.00', spendSources: ['entered'], leads: 10, customers: 2, revenue: '6000.00', cpl: '100.00', cac: '500.00', roas: '6.00', paybackMonths: '2.0', reasons: reasonsNone },
    { key: 'events', spend: '250.00', spendSources: ['entered'], leads: 0, customers: 0, revenue: '0.00', cpl: null, cac: null, roas: '0.00', paybackMonths: null, reasons: { cpl: 'no_leads', cac: 'no_customers', roas: null, payback: 'no_customers' } },
  ],
  platforms: [{ key: 'google', spend: '300.00', spendSources: ['ad_sync'], leads: 1, customers: 1, revenue: '1200.00', cpl: '300.00', cac: '300.00', roas: '4.00', paybackMonths: '3.0', reasons: reasonsNone }],
  adCampaigns: [{ key: 'ac1', name: 'Search · Brand', platform: 'google', spend: '300.00', spendSources: ['ad_sync'], leads: 1, customers: 1, revenue: '1200.00', cpl: '300.00', cac: '300.00', roas: '4.00', paybackMonths: '3.0', reasons: reasonsNone }],
  total: { key: 'total', spend: '1550.00', spendSources: ['ad_sync', 'entered'], leads: 11, customers: 3, revenue: '7200.00', cpl: '140.91', cac: '516.67', roas: '4.65', paybackMonths: '2.6', reasons: reasonsNone },
};

describe('Analytics › Measure › Costs and payback (M28-05)', () => {
  it('shows CAC and ROAS by channel and saves the gross margin', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'PUT' ? answer(200, { grossMarginPct: 50 }) : answer(200, costs)));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} initialTab="costs" />);
    expect((await screen.findAllByText('6.00×')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('No gross margin set: payback is on revenue').length).toBeGreaterThan(0);
    // By ad platform and by ad campaign, where the spend came from, and why a figure is "–".
    expect(screen.getByRole('heading', { name: 'By ad platform' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'By ad campaign' })).toBeTruthy();
    expect(screen.getAllByText(/no customers/).length).toBeGreaterThan(0);
    // A brand narrows the report.
    fireEvent.change(screen.getByLabelText('Brand'), { target: { value: 'b1' } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('brandId=b1'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Gross margin (%)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save margin' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(true));
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')!;
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ grossMarginPct: 50 });
  });

  it('tells a person without budget access why, in Hindi, without calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderIn('hi', <MeasureHome {...props} canMoney={false} initialTab="costs" />);
    expect(await screen.findByText('लागत के लिए हर ब्रांड की बजट पहुँच चाहिए')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const offlineUpload: OfflineUpload = { id: 'u1', name: 'shop', via: 'csv', rows: 5, matched: 2, noConsent: 0, unmatched: 1, duplicates: 1, invalid: 1, queuedForAds: 1, problems: [{ row: 5, code: 'amount' }], createdBy: 'Asha Rao', createdAt: '2026-12-10T10:00:00Z' };

describe('Analytics › Measure › Offline sales (M28-06)', () => {
  it('uploads a CSV file, shows the counts and the rows that could not be used, and matches again', async () => {
    let list: OfflineList = { items: [], currency: 'INR', unmatchedWaiting: 0, maxRows: 5000, canUpload: true };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && String(url).includes('/rematch')) return answer(201, { tried: 1, matched: 1, queuedForAds: 0 });
      if (init?.method === 'POST') {
        list = { ...list, items: [offlineUpload], unmatchedWaiting: 1 };
        return answer(201, offlineUpload);
      }
      return answer(200, list);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} initialTab="offline" />);
    expect(await screen.findByText('No offline sales yet')).toBeTruthy();
    const csv = 'order id,email,amount\nPOS-1,a@b.example,2500';
    const file = new File([csv], 'shop.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
    await waitFor(() => expect((screen.getByLabelText('Upload name') as HTMLInputElement).value).toBe('shop'));
    fireEvent.click(screen.getByRole('button', { name: 'Upload and match' }));
    expect(await screen.findByText('Row 5: amount is not a number')).toBeTruthy();
    expect(screen.getAllByText('No consent').length).toBeGreaterThan(0);
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ name: 'shop', csv });
    fireEvent.click(await screen.findByRole('button', { name: 'Match again (1 waiting)' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/rematch'))).toBe(true));
  });

  it('shows the log without the upload card to someone who may not upload (Arabic)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items: [offlineUpload], currency: 'INR', unmatchedWaiting: 1, maxRows: 5000, canUpload: false } satisfies OfflineList)));
    renderIn('ar', <MeasureHome {...props} initialTab="offline" />);
    expect(await screen.findByText('يتطلب رفع المبيعات خارج الإنترنت صلاحية إدارة التكاملات لكل العلامات التجارية.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /المطابقة مرة أخرى/ })).toBeNull();
    expect(screen.getAllByText('shop').length).toBeGreaterThan(0);
  });
});

const cfoReport: CfoReport = {
  from: '2026-09-14',
  to: '2026-12-12',
  currency: 'INR',
  revenueSource: 'mkt',
  revenueNote: 'mkt_revenue',
  mktRevenue: { wonDeals: '5000.00', purchases: '1000.00' },
  headline: { spend: '1000.00', revenue: '6000.00', totalRevenue: null, marketingShare: null, roas: '6.00', leads: 10, customers: 2, cac: '500.00', paybackMonths: null, grossMarginPct: null },
  channels: [{ key: 'email', spend: '1000.00', leads: 10, customers: 2, revenue: '6000.00', cpl: '100.00', cac: '500.00', roas: '6.00', paybackMonths: null }],
  mmm: { finishedAt: '2026-12-01T10:00:05Z', source: 'company', weeks: 104, channels: [{ key: 'email', roi: { mean: 3.07, low: 2.77, high: 3.39 }, share: 0.25 }] },
  lift: [{ id: 't1', name: 'Diwali holdout', kind: 'audience', endedAt: '2026-11-20T10:00:00Z', verdict: 'proven', relative: { estimate: 0.42, low: 0.12, high: 0.71 } }],
  generatedAt: '2026-12-12T10:00:00Z',
};

describe('Analytics › Measure › CFO report (M28-07)', () => {
  it('shows the headline, the note about revenue, the proof, and saves a copy', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? answer(201, { id: 's1', title: 'Board pack', from: cfoReport.from, to: cfoReport.to, revenueSource: 'mkt', createdBy: 'Asha Rao', createdAt: '2026-12-12T10:00:00Z', report: cfoReport })
        : answer(200, { report: cfoReport, saved: [], canSave: true } satisfies CfoPreview),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MeasureHome {...props} initialTab="cfo" />);
    expect(await screen.findByText('Revenue: won deals and purchases recorded in WHIN-MKT, offline sales included (WHIN-Finance is not linked).')).toBeTruthy();
    expect(screen.getByText(/^Won deals .*5,000\.00 \+ purchases less refunds .*1,000\.00/)).toBeTruthy();
    expect(screen.getAllByText('6.00×').length).toBeGreaterThan(0);
    expect(screen.getByText('3.07 (2.77 to 3.39)')).toBeTruthy();
    expect(screen.getByText(/Diwali holdout/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title of the copy'), { target: { value: 'Board pack' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save a copy' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ title: 'Board pack', from: cfoReport.from, to: cfoReport.to });
  });

  it('says where revenue came from when WHIN-Finance is linked (Arabic), without a save card for viewers', async () => {
    const finance: CfoReport = { ...cfoReport, revenueSource: 'finance', revenueNote: 'finance_partial', mktRevenue: null, headline: { ...cfoReport.headline, totalRevenue: '20000.00', marketingShare: '30.0' } };
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { report: finance, saved: [], canSave: false } satisfies CfoPreview)));
    renderIn('ar', <MeasureHome {...props} initialTab="cfo" />);
    expect(await screen.findByText('الإيراد: الفواتير المدفوعة من WHIN-Finance في الفترة؛ وإيراد التسويق هو الجزء المرتبط بعميل محتمل.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'حفظ نسخة' })).toBeNull();
    expect(screen.getByText('لدى WHIN-Finance فواتير أكثر مما يقرأه تقرير واحد (2,000): قد يكون الإيراد أقل من الحقيقي.')).toBeTruthy();
  });
});
