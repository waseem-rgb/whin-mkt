// @vitest-environment jsdom
// M13-03 / M13-04 screens: offline conversions per ad account (on/off, events, counts, the upload log,
// a failed event with its reason and Retry, no Retry for read-only people) and pacing (suggestions
// as AI chips with Apply / Dismiss, the change log with Undo, settings only for an Owner or Manager,
// caps per ad campaign) in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { BudgetChange, ConversionsAnswer, PacingAnswer } from '@/lib/ads';
import { WhinUiProviders } from '../whin-ui-providers';
import { ConversionsPanel } from './conversions-panel';
import { PacingPanel } from './pacing-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/ads' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ACCOUNT = { id: 'ad510000-0000-4000-8000-110000000002', name: 'Lotus Home Social', platform: 'meta' as const };

const conversions = (change: Partial<ConversionsAnswer> = {}): ConversionsAnswer => ({
  canManage: true,
  financeLinked: false,
  events: ['lead', 'qualified', 'won', 'paid'],
  accounts: [
    {
      ...ACCOUNT,
      brand: { id: 'b1', name: 'Lotus Home' },
      state: 'connected',
      api: 'Meta Conversions API',
      enabled: true,
      sendEvents: ['lead', 'qualified', 'won', 'paid'],
      eventNames: { lead: 'Lead', qualified: 'QualifiedLead', won: 'ConvertedLead', paid: 'Purchase' },
      windowDays: 62,
      failingUploads: 3,
      updatedBy: 'Priya Shah',
      updatedAt: '2026-12-03T10:00:00.000Z',
      last30: { sent: 12, failed: 1, pending: 2, skipped: 4 },
    },
  ],
  uploads: [{ id: 'u1', account: ACCOUNT, at: '2026-12-04T05:00:00.000Z', trigger: 'auto', status: 'partly', sent: 3, failed: 1, skipped: 1, duplicates: 0, error: null }],
  items: [
    {
      id: 'c1000000-0000-4000-8000-000000000001',
      account: ACCOUNT,
      lead: { id: 'l1', title: 'Asha Rao · Sofa enquiry' },
      event: 'won',
      eventId: 'whin-l1-won',
      occurredAt: '2026-12-03T09:00:00.000Z',
      value: '50000',
      currency: 'INR',
      status: 'failed',
      reason: 'invalid_click_id',
      attempts: 1,
      nextAttemptAt: null,
      matchedWith: [],
      sentAt: null,
    },
  ],
  ...change,
});

const change = (over: Partial<BudgetChange>): BudgetChange => ({
  id: 'bc000000-0000-4000-8000-000000000001',
  status: 'suggested',
  adCampaign: { id: 'ac1', name: 'Diwali · Prospecting', account: 'Lotus Home Social', platform: 'meta' },
  before: '1000',
  after: '1200',
  currency: 'INR',
  direction: 'raise',
  reasons: [
    { code: 'pacing_budget_limited', params: { used: 95, results: 20 } },
    { code: 'pacing_room_left', params: { remaining: '100000.00', days: 10 } },
  ],
  confidence: '0.70',
  refusedCode: null,
  madeBy: 'agent',
  by: 'Ads agent · Priya Shah',
  appliedAt: null,
  undoneAt: null,
  undoneBy: null,
  undoOf: null,
  createdAt: '2026-12-04T02:00:00.000Z',
  ...over,
});

const pacing = (over: Partial<PacingAnswer> = {}): PacingAnswer => ({
  today: '2026-12-04',
  currency: 'INR',
  settings: { mode: 'suggest', maxChangePercent: 20, maxChangesPerDay: 5, updatedBy: null, updatedAt: null },
  agent: { enabled: true, autonomy: 'approve', dailyActions: 50 },
  canEditSettings: true,
  canChange: true,
  canCheck: true,
  latestCheck: { id: 'k1', day: '2026-12-04', trigger: 'daily', mode: 'suggest', status: 'done', outcomeCode: null, campaigns: 3, suggestions: 1, applied: 0, by: 'Priya Shah', at: '2026-12-04T02:00:00.000Z' },
  campaigns: [
    {
      id: 'ac1',
      name: 'Diwali · Prospecting',
      account: ACCOUNT,
      whinCampaign: { id: 'w1', name: 'Diwali 2026' },
      platformStatus: 'active',
      active: true,
      currency: 'INR',
      dailyBudget: '1000',
      averageSpend: '950',
      results7: 20,
      caps: [{ kind: 'campaign', label: 'Diwali 2026', remaining: '100000.00', daysLeft: 10 }],
      note: null,
    },
    { id: 'ac2', name: 'Brand search', account: ACCOUNT, whinCampaign: null, platformStatus: 'active', active: true, currency: 'INR', dailyBudget: '500', averageSpend: '300', results7: 2, caps: [], note: 'not_mapped' },
  ],
  changes: [change({}), change({ id: 'bc000000-0000-4000-8000-000000000002', status: 'applied', madeBy: 'person', by: 'Priya Shah', before: '3000', after: '1500', direction: 'lower', appliedAt: '2026-12-03T05:00:00.000Z', adCampaign: { id: 'ac3', name: 'Diwali · Retargeting', account: 'Lotus Home Social', platform: 'meta' } })],
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('Conversions and pacing screens (M13-03, M13-04)', () => {
  it('conversions: per account on/off and events, the failing alert, the upload log, a failed event with its reason and Retry', async () => {
    const fetchMock = vi.fn(async () => json({ ...conversions(), items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <ConversionsPanel initial={conversions()} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect((screen.getByLabelText('Send offline conversions to this account') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText('Won (ConvertedLead)')).toBeTruthy();
    expect(screen.getByText(/The last 3 uploads failed/)).toBeTruthy();
    expect(screen.getByText(/“Paid” events are not sent/)).toBeTruthy();
    expect(screen.getAllByText('Partly done').length).toBeGreaterThan(0);
    expect(screen.getAllByText('The platform does not know the click id').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/v1/ads/conversions/c1000000-0000-4000-8000-000000000001/retry');
    expect(init.method).toBe('POST');
  });

  it('conversions: read-only people cannot switch, upload or retry', () => {
    renderIn('en', <ConversionsPanel initial={conversions({ canManage: false })} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect((screen.getByLabelText('Send offline conversions to this account') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload now' })).toBeNull();
  });

  it('pacing: a suggestion as an AI chip with confidence and reasons; Apply calls the API; the change log offers Undo; caps per campaign', async () => {
    const fetchMock = vi.fn(async () => json(pacing({ changes: [] })));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PacingPanel initial={pacing()} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('Raise the daily budget of Diwali · Prospecting')).toBeTruthy();
    expect(screen.getByText(/Medium confidence/)).toBeTruthy();
    expect(screen.getByText('It spends 95% of its daily budget and brought 20 results in 7 days.')).toBeTruthy();
    expect(screen.getAllByText(/Campaign Diwali 2026: .*1,00,000.* left, 10 days/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not mapped to a campaign: not paced').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Undo' }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain('/v1/ads/pacing/changes/bc000000-0000-4000-8000-000000000001/apply');
  });

  it('pacing: without budget:edit or budget:approve there is no Apply, Undo, Check now or settings form; Arabic labels', () => {
    const { unmount } = renderIn('en', <PacingPanel initial={pacing({ canChange: false, canCheck: false, canEditSettings: false })} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    unmount();
    renderIn('ar', <PacingPanel initial={pacing({ latestCheck: { ...pacing().latestCheck!, status: 'held', outcomeCode: 'instruction_like' } })} timeZone="Asia/Dubai" grouping="international" />);
    expect(screen.getByRole('button', { name: 'افحص الآن' })).toBeTruthy();
    expect(screen.getByText('معلّق')).toBeTruthy();
    expect(screen.getByText(/يبدو اسم حملة كتعليمات/)).toBeTruthy();
  });
});
