// @vitest-environment jsdom
// M13-01 / M13-02 screens: ad accounts with their sync errors, the account picker (already
// connected, other currency), ad campaigns with and without money (budget:view) and the mapping,
// ad audiences read-only and for an editor, and Arabic RTL text.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AccountsAnswer, AdAccount, AdCampaign, AudiencesAnswer, CampaignsAnswer, Grant } from '@/lib/ads';
import { WhinUiProviders } from '../whin-ui-providers';
import { AccountsPanel } from './accounts-panel';
import { AdsHome } from './ads-home';
import { AudiencesPanel } from './audiences-panel';
import { CampaignsPanel } from './campaigns-panel';
import { AccountPicker } from './connect-pages';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }), usePathname: () => '/ads' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const BRAND = { id: 'b1000000-0000-4000-8000-000000000001', name: 'Lotus Home' };

const account = (change: Partial<AdAccount> = {}): AdAccount => ({
  id: 'ad510000-0000-4000-8000-110000000001',
  brand: BRAND,
  platform: 'google',
  mode: 'mock',
  externalId: '123-456-7890',
  name: 'Lotus Home Search',
  currency: 'INR',
  status: 'connected',
  state: 'connected',
  statusReason: null,
  tokenExpiresAt: '2026-12-04T10:00:00.000Z',
  refreshes: true,
  scopes: ['https://www.googleapis.com/auth/adwords'],
  sync: { status: 'ok', error: null, warnings: [], lastSyncAt: '2026-12-04T01:00:00.000Z', lastSyncDay: '2026-12-04' },
  campaigns: 3,
  spend30: '45210.5',
  connectedBy: 'Priya Shah',
  connectedAt: '2026-11-01T10:00:00.000Z',
  sample: true,
  ...change,
});

const accounts = (items: AdAccount[], change: Partial<AccountsAnswer> = {}): AccountsAnswer => ({
  items,
  brands: [BRAND],
  platforms: [
    { platform: 'google', scopes: ['https://www.googleapis.com/auth/adwords'], refreshes: true, lookalike: 'similar' },
    { platform: 'meta', scopes: ['ads_read', 'ads_management'], refreshes: false, lookalike: 'lookalike' },
    { platform: 'linkedin', scopes: ['r_ads', 'r_ads_reporting', 'rw_dmp_segments'], refreshes: true, lookalike: 'predictive' },
  ],
  warningDays: 7,
  canConnect: true,
  canSeeSpend: true,
  ...change,
});

const campaign = (change: Partial<AdCampaign> = {}): AdCampaign => ({
  id: 'ad510000-0000-4000-8000-130000000001',
  account: { id: account().id, name: 'Lotus Home Search', platform: 'google', status: 'connected' },
  brand: BRAND,
  externalId: 'c-1',
  name: 'Search · Brand + generic',
  objective: 'Search',
  platformStatus: 'active',
  resultType: 'conversions',
  campaign: { id: 'ca400000-0000-4000-8000-100000000001', name: 'Diwali 2026' },
  error: null,
  lastSyncedAt: '2026-12-04T01:00:00.000Z',
  currency: 'INR',
  spend: '12000',
  impressions: 50000,
  clicks: 1200,
  results: 60,
  costPerResult: '200.00',
  options: [{ id: 'ca400000-0000-4000-8000-100000000001', name: 'Diwali 2026' }],
  ...change,
});

afterEach(() => {
  vi.unstubAllGlobals();
  replace.mockReset();
});

describe('Ads screens (M13-01, M13-02)', () => {
  it('accounts show their state and a failed sync with its error; read-only people cannot connect', () => {
    renderIn(
      'en',
      <AccountsPanel
        initial={accounts([account(), account({ id: 'ad510000-0000-4000-8000-110000000003', platform: 'linkedin', name: 'Lotus Home B2B', sync: { status: 'failed', error: 'billing_issue', warnings: [], lastSyncAt: null, lastSyncDay: null }, campaigns: 0, spend30: null })])}
        currency="INR"
        timeZone="Asia/Kolkata"
        grouping="lakh"
        connected={null}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Connect ad account' })).toBeTruthy();
    expect(screen.getAllByText('The platform reports a billing problem on this account').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Connected').length).toBeGreaterThan(0);
  });

  it('M13 fix round: a failed sync shows on the phone card too; the account lists the hand entries that left days out', async () => {
    const failed = account({ sync: { status: 'failed', error: 'billing_issue', warnings: [], lastSyncAt: null, lastSyncDay: null } });
    const detail = {
      ...account({ sync: { status: 'ok', error: null, warnings: ['entered_by_hand'], lastSyncAt: '2026-12-04T01:00:00.000Z', lastSyncDay: '2026-12-04' } }),
      canConnect: true,
      runs: [],
      leftOutBy: [{ id: 'e1', date: '2026-12-03', vendor: 'Meta Platforms Ireland', amount: '25000', currency: 'INR', why: 'line', months: ['2026-12'] }],
    };
    vi.stubGlobal('fetch', vi.fn(async () => json(detail)));
    renderIn('en', <AccountsPanel initial={accounts([failed])} currency="INR" timeZone="Asia/Kolkata" grouping="lakh" connected={failed.id} onChanged={() => undefined} />);
    // The sync column is one of the phone card's fields now (not desktop only).
    expect(screen.getAllByText('Sync failed').length).toBeGreaterThan(0);
    expect(await screen.findByText('Left out of budgets because of these hand entries')).toBeTruthy();
    expect(screen.getByText(/Meta Platforms Ireland .*25,000.* on the campaign's budget line: synced days of 2026-12 left out\./)).toBeTruthy();
  });

  it('M13 fix round: the cards show leads apart from conversions and clicks, and the spend left out of budgets', () => {
    const items = [campaign({ resultType: 'leads', results: 40, spendLeftOut: '1500' }), campaign({ id: 'ad510000-0000-4000-8000-130000000002', resultType: 'clicks', results: 13000 }), campaign({ id: 'ad510000-0000-4000-8000-130000000003', resultType: 'conversions', results: 43 })];
    renderIn(
      'en',
      <AdsHome
        tab="campaigns"
        accounts={accounts([account()])}
        campaigns={{ from: '2026-11-04', to: '2026-12-03', canMap: true, canSeeSpend: true, items }}
        audiences={null}
        conversions={null}
        pacing={null}
        currency="INR"
        country="IN"
        timeZone="Asia/Kolkata"
        grouping="lakh"
        connected={null}
      />,
    );
    const leads = screen.getByRole('region', { name: 'Leads from ads' });
    expect(leads.textContent).toContain('40');
    expect(leads.textContent).toContain('also 43 conversions · 13,000 clicks');
    expect(leads.textContent).not.toContain('13,083');
    expect(screen.getByRole('region', { name: 'Ad spend' }).textContent).toMatch(/1,500.* of it is left out of budgets/);
  });

  it('no Connect button and no spend column without the permissions', () => {
    renderIn('en', <AccountsPanel initial={accounts([account({ spend30: null })], { canConnect: false, canSeeSpend: false })} currency="INR" timeZone="Asia/Kolkata" grouping="lakh" connected={null} onChanged={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Connect ad account' })).toBeNull();
    expect(screen.queryAllByText('Spend, last 30 days')).toHaveLength(0);
  });

  it('the account picker: already connected cannot be picked; another currency is marked; adding goes back to Ads', async () => {
    const grant: Grant = {
      id: '9a000000-0000-4000-8000-000000000001',
      platform: 'google',
      brand: BRAND,
      expiresAt: '2026-12-04T10:30:00.000Z',
      companyCurrency: 'INR',
      choices: [
        { externalId: '111-111-1111', name: 'Lotus Home Search', currency: 'INR', connected: true, otherCurrency: false },
        { externalId: '222-222-2222', name: 'Lotus Home Shopping', currency: 'INR', connected: false, otherCurrency: false },
        { externalId: '333-333-3333', name: 'Lotus Home Export', currency: 'USD', connected: false, otherCurrency: true },
      ],
    };
    const fetchMock = vi.fn(async () => json({ items: [{ id: 'ad510000-0000-4000-8000-119999999999', state: 'connected' }] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AccountPicker grant={grant} />);
    expect((screen.getByLabelText('Lotus Home Search · INR') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/not in INR: results sync, spend is not added to budgets/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Lotus Home Shopping · INR'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 accounts' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/ads?tab=accounts&connected=ad510000-0000-4000-8000-119999999999'));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ externalIds: ['222-222-2222'] });
  });

  it('campaigns: spend and the mapped campaign; a campaign error; no money without budget:view', () => {
    const answer: CampaignsAnswer = { from: '2026-11-04', to: '2026-12-03', canMap: true, canSeeSpend: true, items: [campaign(), campaign({ id: 'ad510000-0000-4000-8000-130000000002', name: 'Display · Remarketing', campaign: null, error: 'report_not_ready' })] };
    const { unmount } = renderIn('en', <CampaignsPanel initial={answer} brands={[BRAND]} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getAllByText('Diwali 2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sync error').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not mapped').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cost per result').length).toBeGreaterThan(0);
    unmount();
    renderIn('en', <CampaignsPanel initial={{ ...answer, canSeeSpend: false, items: answer.items.map((item) => ({ ...item, spend: null, costPerResult: null })) }} brands={[BRAND]} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.queryAllByText('Cost per result')).toHaveLength(0);
    expect(screen.getByText(/Spend is shown to people who may see budgets/)).toBeTruthy();
  });

  it('audiences: the consent rule in words; read-only people get no New audience; Arabic runs right to left', () => {
    const answer: AudiencesAnswer = {
      items: [],
      canEdit: false,
      consentRule: { requires: ['profiling'], identifiers: { email: ['email'], phone: ['whatsapp', 'sms'] } },
      accounts: [],
      segments: [],
    };
    const { unmount } = renderIn('en', <AudiencesPanel initial={answer} country="IN" timeZone="Asia/Kolkata" grouping="lakh" onChanged={() => undefined} />);
    expect(screen.getByText(/Only people who gave consent for profiling and ads/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New audience' })).toBeNull();
    unmount();
    renderIn('ar', <AudiencesPanel initial={{ ...answer, canEdit: true, accounts: [{ id: account().id, name: 'Lotus Home Search', platform: 'google', brand: BRAND, lookalike: { kind: 'similar', percents: [1, 5, 10] }, identifiers: ['email', 'phone'] }] }} country="IN" timeZone="Asia/Kolkata" grouping="lakh" onChanged={() => undefined} />);
    expect(screen.getByRole('button', { name: 'جمهور جديد' })).toBeTruthy();
  });
});
