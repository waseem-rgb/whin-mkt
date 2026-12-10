// @vitest-environment jsdom
// M03-01, M03-02: the guided create (Period → Goals → Budget → Review), the split editor's live
// "remaining to allocate" (exact, lakh grouping), and the plan page in EN / AR / HI.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Line, Plan } from '@/lib/plans';
import { WhinUiProviders } from '../whin-ui-providers';
import { PlanCreate, type PlanDefaults, quartersFor } from './plan-create';
import { PlanDetail } from './plan-detail';
import { BudgetSplitEditor } from './plan-editors';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/plan' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const remaining = () => document.querySelector('.plan-remaining')?.textContent ?? '';
const quarters = quartersFor('2026-04-01', '2027-03-31', 4);

function Split(props: { initial: Line[] }) {
  const [split, setSplit] = useState({ total: '1200000', taxNote: '', lines: props.initial });
  return <BudgetSplitEditor {...split} taxLabel="GST" quarters={quarters} currency="INR" grouping="lakh" onChange={(change) => setSplit((current) => ({ ...current, ...change }))} />;
}

const plan: Plan = {
  id: 'p1',
  name: 'FY 2026-27 marketing plan',
  brandId: null,
  brandName: null,
  periodType: 'year',
  startsOn: '2026-04-01',
  endsOn: '2027-03-31',
  status: 'approved',
  locked: true,
  currency: 'INR',
  owner: { id: 'u1', name: 'Kavya Nair' },
  sample: true,
  updatedAt: '2026-12-01T00:00:00Z',
  quarters,
  taxLabel: 'GST',
  numberFormat: 'lakh',
  version: {
    id: 'v1',
    number: 1,
    status: 'approved',
    total: '1200000',
    taxNote: '',
    reason: null,
    inboxRequestId: null,
    returned: null,
    goals: [
      { id: 'g1', metric: 'leads', label: null, target: '300', targetDate: '2027-03-31', brandId: null, channel: null },
      { id: 'g2', metric: 'roi', label: null, target: '150', targetDate: '2027-03-31', brandId: null, channel: null },
    ],
    lines: [{ id: 'l1', period: 'Q3', campaignName: 'Diwali offer', channel: 'email', amount: '1200000' }],
    allocated: '1200000',
    remaining: '0',
    reconciled: true,
  },
  pending: null,
  editing: null,
  progress: [
    { goalId: 'g1', value: '150', percent: 50, source: 'mkt_contacts' },
    { goalId: 'g2', value: null, percent: null, source: 'no_spend_yet' },
  ],
  can: { edit: false, editBudget: false, submit: false, requestChange: true, discardChange: false, close: true, archive: false },
};

describe('Marketing plan screens (M03-01, M03-02)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    push.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('fiscal quarters for India (April) and a custom period', () => {
    expect(quarters.map((q) => `${q.label} ${q.startsOn}`)).toEqual(['Q1 2026-04-01', 'Q2 2026-07-01', 'Q3 2026-10-01', 'Q4 2027-01-01']);
    expect(quartersFor('2027-01-01', '2027-03-31', 1).map((q) => q.label)).toEqual(['Q1']);
    expect(quartersFor('2026-11-15', '2027-02-10', 4).map((q) => q.label)).toEqual(['Q3', 'Q4']);
  });

  it('split editor: remaining to allocate is exact, in lakh grouping, and must reach 0', () => {
    renderIn('en', <Split initial={[{ period: 'Q3', campaignName: 'Diwali', channel: 'email', amount: '400000.50' }]} />);
    expect(remaining()).toContain('7,99,999.50');
    expect(remaining()).toContain('Must reach 0 before approval');
    fireEvent.click(screen.getByRole('button', { name: 'Put the remainder on the last line' }));
    expect(remaining()).toContain('Matches the total');
    fireEvent.change(screen.getByLabelText(/Amount \(INR\)/), { target: { value: '1200000.01' } });
    expect(remaining()).toContain('Over-allocated by');
    expect(remaining()).toContain('0.01');
  });

  it('guided create: Period → Goals → Budget → Review, then create and submit', async () => {
    const defaults: PlanDefaults = { periodType: 'year', startsOn: '2026-04-01', endsOn: '2027-03-31', quarters, currency: 'INR', taxLabel: 'GST', fiscalYearStartMonth: 4 };
    renderIn('en', <PlanCreate defaults={{ year: defaults, quarter: { ...defaults, periodType: 'quarter', startsOn: '2026-10-01', endsOn: '2026-12-31' } }} brands={[]} brandRequired={false} grouping="lakh" />);
    const next = () => screen.getByRole('button', { name: 'Next' });
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Plan name/), { target: { value: 'FY plan' } });
    fireEvent.change(screen.getByLabelText(/Total budget \(INR\)/), { target: { value: '100000' } });
    expect(screen.getByText(/1 Apr 2026 – 31 Mar 2027/)).toBeTruthy();
    fireEvent.click(next());
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Target/), { target: { value: '300' } });
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.change(screen.getByLabelText(/Campaign slot/), { target: { value: 'Diwali' } });
    fireEvent.change(screen.getByLabelText(/Amount \(INR\)/), { target: { value: '100000' } });
    expect(remaining()).toContain('Matches the total');
    fireEvent.click(next());
    expect(screen.getByText('Leads: 300')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(answer(201, { ...plan, id: 'new1' })).mockResolvedValueOnce(answer(200, plan));
    fireEvent.click(screen.getByRole('button', { name: 'Create and submit for approval' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/plan/new1'));
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body).toMatchObject({ name: 'FY plan', periodType: 'year', total: '100000', goals: [{ metric: 'leads', target: '300' }], lines: [{ period: 'Q1', campaignName: 'Diwali', amount: '100000' }] });
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/v1/plans/new1/submit');
  });

  it('a plan sent back in the Inbox shows who sent it back, when, and the note', () => {
    const sentBack: Plan = {
      ...plan,
      status: 'draft',
      locked: false,
      can: { ...plan.can, edit: true, editBudget: true }, version: { ...plan.version, status: 'draft', returned: { event: 'sent_back', by: 'Waseem', at: '2026-12-10T07:28:00Z', comment: 'reduce budget , keep it within 500000' } },
    };
    renderIn('en', <PlanDetail plan={sentBack} tab="goals" grouping="lakh" timeZone="Asia/Kolkata" />);
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('Sent back by Waseem on');
    expect(banner.textContent).toContain('reduce budget , keep it within 500000');
    expect(banner.textContent).toContain('then press Submit for approval');
    // "Edit the budget" opens the Budget tab in edit mode.
    fireEvent.click(within(banner).getByRole('button', { name: 'Edit the budget' }));
    expect(screen.getByRole('tab', { name: 'Budget' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it.each([
    ['en', 'From contacts created in WHIN-MKT in this period', 'No spend recorded yet', 'Request change'],
    ['ar', 'من جهات الاتصال المُنشأة في WHIN-MKT خلال هذه الفترة', 'لم يُسجَّل أي إنفاق بعد', 'طلب تعديل'],
    ['hi', 'इस अवधि में WHIN-MKT में बने संपर्कों से', 'अभी कोई ख़र्च दर्ज नहीं', 'बदलाव का अनुरोध'],
  ] as const)('plan page in %s: locked banner, progress with sources', (locale, source, noSpend, action) => {
    renderIn(locale, <PlanDetail plan={plan} tab="goals" grouping="lakh" timeZone="Asia/Kolkata" />);
    expect(screen.getByText(source)).toBeTruthy();
    expect(screen.getByText(noSpend)).toBeTruthy();
    expect(screen.getByRole('button', { name: action })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toBeTruthy();
    expect(document.body.textContent).toContain('12,00,000.00');
  });
});
