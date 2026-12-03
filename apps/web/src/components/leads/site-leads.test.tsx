// @vitest-environment jsdom
// M08-07 / M08-10 / M08-08 follow-up screens: Settings › Lead sites (the catalogue "to confirm with
// owner", connecting shows the address and secret once, read-only without company:edit), one site
// connection's health with the paste box, Cost per lead & ROI (one table per currency, a chart, costs
// typed by Owners only), the WhatsApp qualifying flow card, and phone numbers kept left to right in
// Arabic. In English and Arabic.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { ltrText } from '@/lib/leads';
import type { QualifyingFlow, RoiReport, SiteConnection, SiteConnectionDetail, SiteInfo } from '@/lib/site-leads';
import { WhinUiProviders } from '../whin-ui-providers';
import { LeadRoiPage } from './lead-roi';
import { QualifyingFlowCard } from './qualifying-flow';
import { SiteConnectionView } from './site-connection';
import { SiteLeadsSettings } from './site-leads';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/settings/lead-sites' }));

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

const sample = { from: 'buyleads@indiamart.example', subject: 'Buy lead: Teak sofa set', text: 'Enquiry ID: 01\nName: Test Buyer\nMobile: +91 99110 00001' };
const sites: SiteInfo[] = [
  { code: 'indiamart', label: 'IndiaMART', country: 'IN', kind: 'b2b', source: 'site_indiamart', methods: ['email', 'webhook', 'csv'], status: 'to_confirm', sample },
  { code: 'bayut', label: 'Bayut', country: 'AE', kind: 'property', source: 'site_bayut', methods: ['email', 'webhook', 'csv'], status: 'to_confirm', sample },
];
const connection: SiteConnection = {
  id: 'c0f90000-0000-4000-8000-400000000001',
  brand: { id: 'b1', name: 'Lotus Home' },
  site: 'indiamart',
  siteLabel: 'IndiaMART',
  source: 'site_indiamart',
  name: 'Lotus Home on IndiaMART',
  method: 'email',
  status: 'active',
  secretLast4: 'ab12',
  inboundAddress: 'lotus-home+indiamart-5eed0001@leads.whin-mkt.example',
  csvMapping: {},
  defaultBasis: 'service_reply_only',
  campaign: null,
  received: 2,
  lastLeadAt: '2026-12-03T08:00:00Z',
  lastError: null,
  health: 'healthy',
  url: 'http://localhost:4220/v1/public/site-leads/c0f90000-0000-4000-8000-400000000001',
  createdBy: 'Owner',
  createdAt: '2026-11-20T08:00:00Z',
};
const detail: SiteConnectionDetail = {
  ...connection,
  errors24h: 1,
  log: [
    { id: 'g1', kind: 'lead', via: 'email', enquiryId: 'IM-1', leadId: 'l1', outcome: 'created', listing: 'Teak sofa set', consent: false, at: '2026-12-03T08:00:00Z' },
    { id: 'g2', kind: 'error', via: 'email', enquiryId: null, leadId: null, outcome: 'site_lead_parse_failed', listing: null, consent: false, at: '2026-12-03T07:00:00Z' },
  ],
  sample,
  fields: ['enquiryId', 'name', 'email', 'phone'],
  canEdit: true,
  canImport: true,
  canTest: true,
};
const row = (key: string, label: string | null, cost: string, revenue: string) => ({ key, label, leads: 2, mqls: 1, sqls: 1, won: 1, sqlRate: '50.0', cost, revenue, costPerLead: '7500', costPerMql: '15000', costPerSql: '15000', costPerWon: '15000', roi: '380.0' });
const report: RoiReport = {
  from: '2026-11-04',
  to: '2026-12-03',
  by: 'source',
  brandId: null,
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  timeZone: 'Asia/Kolkata',
  companyCurrency: 'INR',
  revenueSource: 'mkt',
  financeConnected: false,
  financeNote: null,
  wonWithoutAmount: 0,
  tables: [
    { currency: 'INR', rows: [row('site_indiamart', null, '15000', '72000')], total: row('_total', null, '15000', '72000'), chart: { max: '72000', items: [{ key: 'site_indiamart', label: null, cost: '15000', revenue: '72000', costLevel: '20.83', revenueLevel: '100.00' }] } },
    { currency: 'AED', rows: [row('site_bayut', null, '0', '9500')], total: row('_total', null, '0', '9500'), chart: { max: '9500', items: [] } },
  ],
  wonDeals: [{ id: 'l1', at: '2026-12-01T08:00:00Z', source: 'site_indiamart', campaign: null, name: '•••', amount: '72000', currency: 'INR' }],
  sources: ['site_indiamart', 'site_bayut', 'manual'],
  canEditCosts: false,
};
const flow: QualifyingFlow = {
  brandId: 'b1',
  enabled: true,
  questions: [{ id: 'q1', kind: 'buttons', text: 'What budget do you have in mind?', options: ['Under 50k', '50k to 1 lakh'], field: 'budget' }],
  sources: ['click_to_whatsapp', 'missed_call'],
  updatedBy: 'Owner',
  updatedAt: '2026-12-02T08:00:00Z',
  maxQuestions: 5,
  canEdit: true,
};

describe('Settings › Lead sites (M08-07)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('lists the connections and every site as "to confirm with owner"; connecting shows the address and secret once', async () => {
    const fetchMock = vi.fn(async () => answer(201, { ...connection, id: 'new', name: 'Desert Bloom on Bayut', secret: 'whsec_shown_once' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <SiteLeadsSettings connections={[connection]} sites={sites} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit timeZone="Asia/Kolkata" />);
    expect(screen.getByText('Lotus Home on IndiaMART')).toBeTruthy();
    expect(screen.getAllByText(en('sites.toConfirm')).length).toBe(2);
    fireEvent.click(screen.getAllByRole('button', { name: en('sites.connect') })[1]!);
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText(new RegExp(en('sites.name'))) as HTMLInputElement).value).toBe('Lotus Home on Bayut');
    fireEvent.click(within(dialog).getByRole('button', { name: en('sites.connect') }));
    await waitFor(() => expect(screen.getByDisplayValue('whsec_shown_once')).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/site-leads/connections');
    expect(JSON.parse(String(init.body))).toMatchObject({ brandId: 'b1', site: 'bayut', method: 'email', defaultBasis: 'service_reply_only' });
  });

  it('read-only in Arabic without company:edit: no connect buttons', () => {
    renderIn('ar', <SiteLeadsSettings connections={[connection]} sites={sites} brands={[{ id: 'b1', name: 'Lotus Home' }]} canEdit={false} timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: ar('sites.title') })).toBeTruthy();
    expect(screen.getByText(ar('sites.readOnly'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar('sites.connect') })).toBeNull();
  });

  it('a connection: health and log; the paste box reads the sample email without saving', async () => {
    const fetchMock = vi.fn(async () => answer(200, { parsed: true, preview: { enquiryId: '01', fields: { name: 'Test Buyer', phone: '+919911000001' }, consent: null, basis: 'service_reply_only' }, outcome: null }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <SiteConnectionView connection={detail} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('lotus-home+indiamart-5eed0001@leads.whin-mkt.example')).toBeTruthy();
    expect(screen.getByText(en('sites.code.site-lead-parse-failed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('sites.useSample') }));
    fireEvent.click(screen.getByRole('button', { name: en('sites.tryParse') }));
    await waitFor(() => expect(screen.getByText('Test Buyer')).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/v1/site-leads/connections/${detail.id}/parse`);
    expect(JSON.parse(String(init.body))).toMatchObject({ save: false, from: sample.from });
    expect(screen.getAllByText(en('sites.basis.service-reply-only')).length).toBe(2);
  });
});

describe('Cost per lead & ROI (M08-10)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('one table per currency, never added together; the Viewer sees no cost buttons', () => {
    renderIn('en', <LeadRoiPage first={report} costs={[]} grouping="lakh" />);
    expect(screen.getAllByText(en('roi.tableTitle').replace('{currency}', 'INR')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(en('roi.tableTitle').replace('{currency}', 'AED')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('IndiaMART').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^72,000(\.00)?$/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: en('roi.addCost') })).toBeNull();
  });

  it('changing the grouping reloads the report by campaign; in Arabic the page is translated', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...report, by: 'campaign' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <LeadRoiPage first={{ ...report, canEditCosts: true }} costs={[]} grouping="international" />);
    expect(screen.getByRole('button', { name: ar('roi.addCost') })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(ar('roi.by')), { target: { value: 'campaign' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain('by=campaign');
  });
});

describe('WhatsApp qualifying flow (M08-08)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the questions and saves them', async () => {
    const fetchMock = vi.fn(async () => answer(200, flow));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <QualifyingFlowCard brands={[{ id: 'b1', name: 'Lotus Home' }]} first={flow} timeZone="Asia/Kolkata" />);
    expect(screen.getByDisplayValue('What budget do you have in mind?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('leads.qualifying.save') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/qualifying-flows/b1');
    expect(JSON.parse(String(init.body))).toMatchObject({ enabled: true, questions: [{ kind: 'buttons', field: 'budget', options: ['Under 50k', '50k to 1 lakh'] }] });
  });

  it('a phone number used as a name keeps its "+" at the start in Arabic', () => {
    expect(ltrText('+971 50 000 0131')).toBe('⁦+971 50 000 0131⁩');
    expect(ltrText('Omar Haddad')).toBe('Omar Haddad');
  });
});
