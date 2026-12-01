// @vitest-environment jsdom
// M03-04, M03-03: Budget & spend — the source shown on the figures, exact line totals in lakh
// grouping, the Finance sync chip with its reason and Retry, the switch confirmation, AR (RTL).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Overview } from '@/lib/spend';
import { WhinUiProviders } from '../whin-ui-providers';
import { BudgetSpend } from './budget-spend';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/budget' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const line = { planId: 'p1', planName: 'FY plan', planStatus: 'approved', slotId: 's1', lineId: 'l1', period: 'Q3', campaignName: 'Diwali offer', channel: 'ads', amount: '250000', code: 'mkt-00000000-00000002' };
const overview = (source: 'builtin' | 'finance', sync: 'synced' | 'failed' | null = null): Overview => ({
  source,
  financeConnected: source === 'finance',
  refreshedAt: source === 'finance' ? '2026-12-02T05:12:00Z' : null,
  refreshStatus: source === 'finance' ? 'ok' : 'never',
  refreshReason: null,
  can: { switchSource: true, refresh: true, edit: true },
  currency: 'INR',
  plans: [{ id: 'p1', name: 'FY plan', status: 'approved', startsOn: '2026-04-01', endsOn: '2027-03-31' }],
  targets: [line],
  plan: {
    planId: 'p1',
    currency: 'INR',
    source,
    refreshedAt: null,
    budget: '250000',
    committed: '95000',
    actual: '118000.5',
    remaining: '36999.5',
    byLine: [{ ...line, budget: '250000', committed: '95000', actual: '118000.5', remaining: '36999.5', sync: sync ? { status: sync, reason: sync === 'failed' ? 'finance_refused' : null, syncedAt: null, financeId: null } : null }],
    byQuarter: [{ key: 'Q3', budget: '250000', committed: '95000', actual: '118000.5', remaining: '36999.5' }],
    byChannel: [{ key: 'ads', budget: '250000', committed: '95000', actual: '118000.5', remaining: '36999.5' }],
    untagged: { committed: '60000', actual: '12999' },
    removedLines: null,
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('Budget & spend (M03-04, M03-03)', () => {
  it('built in: names the source and shows exact figures per line in lakh grouping', () => {
    renderIn('en', <BudgetSpend initial={overview('builtin')} tab="overview" grouping="lakh" timeZone="Asia/Kolkata" canSwitchSource />);
    expect(screen.getByText('Spend: entered in WHIN-MKT')).toBeTruthy();
    expect(document.body.textContent).toContain('1,18,000.50');
    expect(document.body.textContent).toContain('mkt-00000000-00000002');
    expect(screen.queryByRole('button', { name: /Refresh now/ })).toBeNull();
    expect(screen.queryByText('WHIN-Finance', { selector: 'th' })).toBeNull();
  });

  it('from Finance: refreshed time, failed line with reason and Retry', async () => {
    const fetchMock = vi.fn(async (url: string) => answer(200, url.includes('/overview') ? overview('finance', 'synced') : overview('finance', 'synced').plan));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <BudgetSpend initial={overview('finance', 'failed')} tab="overview" grouping="lakh" timeZone="Asia/Kolkata" canSwitchSource />);
    expect(screen.getByText('Spend: from WHIN-Finance')).toBeTruthy();
    expect(screen.getByText(/refreshed/)).toBeTruthy();
    expect(screen.getByText('WHIN-Finance refused the budget')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/spend/plans/p1/finance-sync', expect.objectContaining({ method: 'POST' })));
  });

  it('MF-1: spend on removed lines has its own row in the breakdowns and a note', () => {
    const data = overview('builtin');
    const removed = { key: 'removed_lines', removed: true as const, budget: '0', committed: '0', actual: '138601.6', remaining: '-138601.6', count: 4 };
    data.plan = { ...data.plan!, removedLines: removed, byQuarter: [...data.plan!.byQuarter, removed], byChannel: [...data.plan!.byChannel, removed] };
    renderIn('en', <BudgetSpend initial={data} tab="overview" grouping="lakh" timeZone="UTC" canSwitchSource />);
    expect(screen.getAllByText('Spend on removed lines', { selector: 'th' })).toHaveLength(2);
    expect(document.body.textContent).toMatch(/Spend on removed lines \(tagged.*actual [^0-9]*1,38,601.60/);
  });

  it('switching the source asks first and says nothing is counted twice', () => {
    renderIn('en', <BudgetSpend initial={overview('builtin')} tab="overview" grouping="lakh" timeZone="UTC" canSwitchSource />);
    fireEvent.click(screen.getByRole('button', { name: 'Use WHIN-Finance for spend' }));
    expect(screen.getByText(/nothing is counted twice/)).toBeTruthy();
  });

  it('Arabic', () => {
    renderIn('ar', <BudgetSpend initial={overview('finance', 'synced')} tab="overview" grouping="lakh" timeZone="UTC" canSwitchSource={false} />);
    expect(screen.getByText('الإنفاق: من WHIN-Finance')).toBeTruthy();
    expect(screen.getByText('متزامن')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'استخدام الإنفاق المُدخل في WHIN-MKT' })).toBeNull();
  });
});
