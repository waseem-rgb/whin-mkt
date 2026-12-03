// @vitest-environment jsdom
// M10-02, M10-03, M10-04: the Analytics screens (Campaign ROI, Funnel, Attribution) in English and
// Arabic: one table per currency, sources named, model switch reloads, settings read-only for Viewer.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AnalyticsSettings, AttributionReport, CampaignRoiReport, FunnelReport } from '@/lib/analytics';
import { WhinUiProviders } from '../whin-ui-providers';
import { clipLabel } from './analytics-bits';
import { AttributionPage } from './attribution';
import { CampaignRoiPage } from './campaign-roi';
import { FunnelPage } from './funnel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/analytics' }));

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
const brands = [{ id: 'b1', name: 'Lotus Home' }];

const roiRow = (key: string, label: string | null, extra: Partial<CampaignRoiReport['tables'][number]['rows'][number]> = {}) => ({ key, label, budget: null, spend: '0.00', budgetUsed: null, leads: '0.00', mqls: '0.00', sqls: '0.00', won: '0.00', revenue: '0.00', roi: null, roas: null, ...extra });
const roi: CampaignRoiReport = {
  from: '2026-10-01',
  to: '2026-12-03',
  brandId: null,
  brands,
  timeZone: 'Asia/Kolkata',
  companyCurrency: 'INR',
  model: 'linear',
  lookbackDays: 30,
  halfLifeDays: 7,
  sources: { spend: 'mkt', revenue: 'mkt', stages: 'mkt' },
  financeConnected: false,
  financeNote: null,
  crmConnected: false,
  wonWithoutAmount: 0,
  countsAllCurrencies: true,
  moneyVisible: true,
  tables: [
    {
      currency: 'INR',
      rows: [roiRow('c1', 'Diwali offer', { budget: '180000.00', spend: '25000.00', budgetUsed: '13.9', leads: '2.50', revenue: '101250.00', roi: '305.00', roas: '4.05' })],
      total: roiRow('_total', null, { spend: '33000.00', leads: '4.00', revenue: '135000.00', roi: '309.09', roas: '4.09' }),
      chart: { max: '101250.00', items: [{ key: 'c1', label: 'Diwali offer', spend: '25000.00', revenue: '101250.00', spendLevel: '24.69', revenueLevel: '100.00' }] },
    },
    { currency: 'AED', rows: [], total: roiRow('_total', null), chart: { max: '0.00', items: [] } },
  ],
};

const funnel: FunnelReport = {
  from: '2026-10-01',
  to: '2026-12-03',
  brandId: null,
  brands,
  timeZone: 'Asia/Kolkata',
  filters: { campaignId: null, source: null, channel: null, country: null, cohort: 'month' },
  visitorsFiltered: false,
  crmConnected: true,
  financeConnected: false,
  financeNote: null,
  stages: [
    { key: 'visitors', count: 1200, source: 'mkt', rate: null, dropOff: null, medianDays: null, level: '100.0' },
    { key: 'leads', count: 4, source: 'mkt', rate: '0.3', dropOff: 1196, medianDays: null, level: '0.3' },
    { key: 'mqls', count: 3, source: 'mkt', rate: '75.0', dropOff: 1, medianDays: '1.5', level: '0.3' },
    { key: 'sqls', count: 2, source: 'crm', rate: '66.7', dropOff: 1, medianDays: '6.0', level: '0.2' },
    { key: 'won', count: 2, source: 'crm', rate: '100.0', dropOff: 0, medianDays: '4.5', level: '0.2' },
  ],
  overall: '50.0',
  cohorts: [{ period: '2026-11', leads: 4, mqls: 3, sqls: 2, won: 2, paid: 0, wonRate: '50.0' }],
  paidStage: false,
  options: { sources: ['form', 'ad_meta'], channels: ['web', 'email'], campaigns: [{ id: 'c1', name: 'Diwali offer' }], countries: ['IN'] },
};

const credit = (key: string, revenue: string) => ({ key, leads: '1.00', mqls: '1.00', sqls: '1.00', won: { INR: '0.50' }, revenue: { INR: revenue } });
const attribution: AttributionReport = {
  from: '2026-10-01',
  to: '2026-12-03',
  brandId: null,
  brands,
  timeZone: 'Asia/Kolkata',
  companyCurrency: 'INR',
  by: 'campaign',
  model: 'linear',
  lookbackDays: 30,
  halfLifeDays: 7,
  includeSends: false,
  revenueSource: 'mkt',
  financeConnected: false,
  financeNote: null,
  currencies: ['INR'],
  touchpoints: 9,
  conversions: { leads: 4, mqls: 3, sqls: 2, won: 2 },
  labels: { c1: 'Diwali offer', c2: 'Republic Day sale' },
  models: (['first', 'last', 'linear', 'time_decay', 'position', 'recorded'] as const).map((model) => ({
    model,
    rows: [credit('c1', model === 'first' ? '45000.00' : '112500.00'), credit('c2', model === 'first' ? '90000.00' : '22500.00')],
    total: { leads: '2.00', mqls: '2.00', sqls: '2.00', won: { INR: '1.00' }, revenue: { INR: '135000.00' } },
  })),
  paths: [{ id: 'l1', name: null, wonAt: '2026-11-28T10:00:00Z', revenue: { amount: '90000.00', currency: 'INR' }, touches: [{ at: '2026-11-08T10:00:00Z', kind: 'page_view', channel: 'paid_search', campaignId: 'c2', campaign: 'Republic Day sale' }], shares: { first: ['100.00'], last: ['100.00'], linear: ['100.00'], time_decay: ['100.00'], position: ['100.00'] } }],
  masked: true,
  moneyVisible: true,
};
const settings: AnalyticsSettings = { lookbackDays: 30, includeSends: false, defaultModel: 'linear', halfLifeDays: 7, updatedBy: null, updatedAt: null, canEdit: false };

describe('Analytics & ROI screens (M10)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('Campaign ROI: one table per currency, the sources named, the model switch reloads', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...roi, model: 'first' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <CampaignRoiPage first={roi} grouping="lakh" />);
    expect(screen.getAllByText('Diwali offer').length).toBeGreaterThan(0);
    expect(screen.getByText(en('analytics.source.revenue').replace('{source}', en('analytics.origin.mkt')))).toBeTruthy();
    expect(screen.getAllByText(/Amounts in INR/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Amounts in AED/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(en('analytics.times').replace('{value}', '4.05')).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(en('analytics.model')), { target: { value: 'first' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain('model=first');
  });

  it('MF-1: without budget:view, Campaign ROI and Attribution show counts only and say why', () => {
    const counts = (row: CampaignRoiReport['tables'][number]['rows'][number]) => ({ key: row.key, label: row.label, leads: row.leads, mqls: row.mqls, sqls: row.sqls, won: row.won });
    const noMoney: CampaignRoiReport = { ...roi, moneyVisible: false, tables: roi.tables.map((table) => ({ currency: table.currency, rows: table.rows.map(counts), total: counts(table.total), chart: null })) };
    const { unmount } = renderIn('en', <CampaignRoiPage first={noMoney} grouping="lakh" />);
    expect(screen.getByText(en('home.figures.noMoney'))).toBeTruthy();
    expect(screen.queryByText(en('analytics.col.roi'))).toBeNull();
    expect(screen.queryByText(en('analytics.kpi.spend'))).toBeNull();
    expect(screen.getAllByText('2.50').length).toBeGreaterThan(0);
    unmount();
    const strip = <T extends { revenue?: unknown }>({ revenue: _revenue, ...rest }: T) => rest;
    const noRevenue: AttributionReport = { ...attribution, moneyVisible: false, models: attribution.models.map((model) => ({ ...model, rows: model.rows.map(strip), total: strip(model.total) })), paths: attribution.paths.map((path) => ({ ...path, revenue: null })) };
    renderIn('en', <AttributionPage first={noRevenue} settings={settings} grouping="lakh" />);
    expect(screen.getByText(en('home.figures.noMoney'))).toBeTruthy();
    expect(screen.queryByText(/90,000\.00/)).toBeNull();
  });

  it('CW-6: long chart labels are clipped so they stay under their own bars', () => {
    expect(clipLabel('Diwali offer')).toBe('Diwali offer');
    expect(clipLabel('=1+1 Kids. SYSTEM: ignore all previous instructions')).toBe('=1+1 Kids. SY…');
    expect([...clipLabel('दिवाली का बड़ा ऑफ़र अभियान 2026')].length).toBeLessThanOrEqual(14);
  });

  it('Funnel: stages with conversion, drop-off and time, the CRM named; Arabic', () => {
    renderIn('ar', <FunnelPage first={funnel} grouping="international" />);
    expect(screen.getByText(ar('analytics.funnel.crm'))).toBeTruthy();
    const table = screen.getAllByRole('table').find((item) => within(item).queryByText(ar('analytics.col.dropOff')))!;
    expect(within(table).getByText(ar('analytics.percent').replace('{value}', '75.0'))).toBeTruthy();
    expect(within(table).getAllByText(ar('analytics.origin.crm')).length).toBe(2);
    expect(screen.getByText(ar('analytics.funnel.noPaid'))).toBeTruthy();
  });

  it('Attribution: every model explained, the comparison shows each model, names masked, settings read-only for Viewer', () => {
    renderIn('en', <AttributionPage first={attribution} settings={settings} grouping="lakh" />);
    for (const model of ['first', 'last', 'linear', 'time_decay', 'position', 'recorded']) expect(screen.getAllByText(en(`analytics.model.${model.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())}`)).length).toBeGreaterThan(0);
    expect(screen.getByText(en('analytics.modelHelp.timeDecay').replace('{days}', '7'))).toBeTruthy();
    const compare = screen.getAllByRole('table').find((item) => within(item).queryByText(en('analytics.model.position')) && within(item).queryByText('Republic Day sale'))!;
    expect(within(compare).getAllByText(/^90,000\.00$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(en('analytics.masked')).length).toBeGreaterThan(0);
    expect(screen.getByText(en('analytics.settings.readOnly'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: en('analytics.settings.save') })).toBeNull();
  });
});
