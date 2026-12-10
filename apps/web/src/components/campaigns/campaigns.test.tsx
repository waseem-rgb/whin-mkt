// @vitest-environment jsdom
// M04-01, M04-04, M04-06: the campaign wizard's four steps (live audience, slot remaining in lakh
// grouping, save as draft / submit), the record page's tabs and header, the list with filters,
// saved views, bulk results and phone cards, and the approval rules card — in EN / AR / HI.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Campaign, CampaignOptions, CampaignSummary } from '@/lib/campaigns';
import { WhinUiProviders } from '../whin-ui-providers';
import { CampaignApprovalRules } from './approval-rules';
import { CampaignRecord } from './campaign-record';
import { CampaignWizard } from './campaign-wizard';
import { CampaignsList } from './campaigns-list';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh, replace: vi.fn() }), usePathname: () => '/campaigns' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = MESSAGES.en;

const options: CampaignOptions = {
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  today: '2026-12-02',
  numberFormat: 'lakh',
  channels: ['email', 'whatsapp', 'sms'],
  plans: [
    {
      id: 'p1',
      name: 'FY 2026-27 marketing plan',
      status: 'approved',
      brandId: null,
      goals: [{ id: 'g1', metric: 'leads', label: null, target: '300' }],
      slots: [{ slotId: 's1', name: 'Republic Day sale', channel: 'email', period: 'Q4', amount: '100000', used: '0', remaining: '100000' }],
    },
  ],
  segments: [{ id: 'seg1', kind: 'list', name: 'Showroom VIP guests', memberCount: 6 }],
  brands: [{ id: 'b1', name: 'Lotus Home' }],
  brandRequired: false,
  leadSources: ['form', 'business_finder'],
};

const summary: CampaignSummary = {
  id: 'c1',
  name: 'Diwali offer',
  status: 'running',
  brandId: 'b1',
  brandName: 'Lotus Home',
  planId: 'p1',
  planName: 'FY 2026-27 marketing plan',
  goalId: null,
  slotId: 's1',
  segmentIds: ['seg1'],
  channels: ['whatsapp'],
  startsOn: '2026-11-01',
  endsOn: '2026-12-15',
  budget: '180000',
  currency: 'INR',
  owner: { id: 'u1', name: 'Arjun Mehta' },
  ownerName: 'Arjun Mehta',
  sample: true,
  updatedAt: '2026-12-01T00:00:00Z',
  spent: '45000',
  committed: '0',
  leads: null,
  revenue: null,
  roi: null,
  roiSource: 'not_tracked',
  spentSource: 'budget_line',
  leadsSource: null,
  reach: null,
  clicks: null,
  activityCount: 0,
};

const campaign: Campaign = {
  ...summary,
  objective: 'sales',
  goal: null,
  slot: options.plans[0]!.slots[0]!,
  segments: [{ id: 'seg1', name: 'Showroom VIP guests', kind: 'list' }],
  message: 'Up to 30% off',
  leadSource: null,
  version: 1,
  approvedVersion: 1,
  approval: { mode: 'inbox', by: { id: 'u0', name: 'Priya Sharma' }, at: '2026-10-28T06:00:00Z' },
  inboxRequestId: null,
  timeZone: 'Asia/Kolkata',
  today: '2026-12-02',
  numberFormat: 'lakh',
  can: { edit: true, submit: false, moves: ['pause', 'complete'] },
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/audience-preview')) return answer(200, { total: 6, reachable: 4, leftOut: 2, segments: [{ id: 'seg1', name: 'Showroom VIP guests', kind: 'list', total: 6, reachable: 4 }] });
    if (url.endsWith('/activities')) return answer(200, { currency: 'INR', timeZone: 'Asia/Kolkata', today: '2026-12-02', numberFormat: 'lakh', campaign: { id: 'c1', name: 'Diwali offer', status: 'running', channels: ['whatsapp'], startsOn: '2026-11-01', endsOn: '2026-12-15', budget: '180000' }, items: [], totals: { count: 0, cost: null, reach: null, clicks: null, leads: null }, owners: [], can: { edit: true, results: true } });
    if (url.endsWith('/activity')) return answer(200, { items: [{ id: 'a1', version: 1, event: 'approved', actor: { id: 'u0', name: 'Priya Sharma' }, occurredAt: '2026-10-28T06:00:00Z' }] });
    if (url.endsWith('/bulk')) return answer(200, { results: [{ id: 'c1', ok: true, status: 'paused' }, { id: 'c2', ok: false, code: 'campaign_transition_refused', message: 'This campaign’s status does not allow that step.' }] });
    if (url === '/api/v1/campaigns' && init?.method === 'POST') return answer(201, { ...campaign, id: 'new1', status: 'draft' });
    if (url.endsWith('/submit')) return answer(200, { ...campaign, id: 'new1', status: 'awaiting_approval' });
    return answer(200, {});
  });
  vi.stubGlobal('fetch', fetchMock);
  push.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('Campaign wizard (M04-01)', () => {
  it('without lists or segments, the Audience step says how to get people, with links', () => {
    renderIn('en', <CampaignWizard options={{ ...options, segments: [] }} />);
    fireEvent.change(screen.getByLabelText(en['campaigns.field.name'], { exact: false }), { target: { value: 'Republic Day' } });
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.next'] }));
    expect(screen.getByText(en['campaigns.audience.noneTitle'])).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en['campaigns.audience.importLink'] })).toHaveAttribute('href', '/audience/import');
    expect(screen.getByRole('link', { name: en['campaigns.audience.segmentLink'] })).toHaveAttribute('href', '/audience/segments/new');
  });

  it('walks Goal → Audience → Message → Schedule & budget with live counts and the slot remaining, then submits', async () => {
    renderIn('en', <CampaignWizard options={options} />);
    expect(screen.getAllByText(en['campaigns.step.goal']).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(en['campaigns.field.name'], { exact: false }), { target: { value: 'Republic Day' } });
    fireEvent.change(screen.getByLabelText(en['campaigns.field.plan']), { target: { value: 'p1' } });
    fireEvent.change(screen.getByLabelText(en['campaigns.field.slot']), { target: { value: 's1' } });
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.next'] }));
    fireEvent.click(screen.getByLabelText(/Showroom VIP guests/));
    await waitFor(() => expect(document.querySelector('.campaign-slot')?.textContent).toContain('4'));
    expect(document.querySelector('.campaign-slot')?.textContent).toContain(en['campaigns.audience.leftOut']);
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.next'] }));
    fireEvent.click(screen.getByLabelText('Email'));
    fireEvent.change(screen.getByLabelText(en['campaigns.field.message']), { target: { value: 'Weekend sale' } });
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.next'] }));
    // The slot's remaining in lakh grouping.
    expect(document.body.textContent).toContain('1,00,000');
    fireEvent.change(screen.getByLabelText(en['campaigns.field.budget'].replace('{currency}', 'INR')), { target: { value: '150000' } });
    expect(screen.getByText(en['campaigns.slot.over'])).toBeInTheDocument();
    // Lead source: chosen from where the company's contacts come from, by name.
    const source = screen.getByLabelText(en['campaigns.field.leadSource']) as HTMLSelectElement;
    expect([...source.options].map((option) => option.textContent)).toEqual([en['campaigns.leadSource.none'], en['campaigns.leadSource.form'], en['campaigns.leadSource.businessFinder']]);
    fireEvent.change(source, { target: { value: 'business_finder' } });
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.submit'] }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/new1'));
    const created = fetchMock.mock.calls.find(([url, init]) => url === '/api/v1/campaigns' && init?.method === 'POST')!;
    expect(JSON.parse(created[1].body)).toMatchObject({ name: 'Republic Day', planId: 'p1', slotId: 's1', segmentIds: ['seg1'], channels: ['email'], budget: '150000', leadSource: 'business_finder' });
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/new1/submit'))).toBe(true);
  });

  it('saves a draft from the first step', async () => {
    renderIn('en', <CampaignWizard options={options} />);
    fireEvent.change(screen.getByLabelText(en['campaigns.field.name'], { exact: false }), { target: { value: 'Early draft' } });
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.saveDraft'] }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/new1'));
  });
});

describe('Campaign record (M04-01)', () => {
  it.each(['en', 'ar', 'hi'] as const)('shows status, budget vs spent, leads, ROI source, approver and the five tabs (%s)', async (locale) => {
    const m = MESSAGES[locale];
    renderIn(locale, <CampaignRecord campaign={campaign} tab="activities" />);
    expect(screen.getAllByText(m['campaigns.status.running']).length).toBeGreaterThan(0);
    for (const tab of ['activities', 'abTests', 'audience', 'assets', 'log'] as const) expect(screen.getByRole('tab', { name: m[`campaigns.tab.${tab}`] })).toBeInTheDocument();
    expect(await screen.findByText(m['campaigns.activities.emptyTitle'])).toBeInTheDocument();
    expect(screen.getAllByText(m['campaigns.notTracked']).length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('Priya Sharma');
    expect(screen.getByRole('button', { name: m['campaigns.move.pause'] })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: m['campaigns.tab.log'] }));
    await waitFor(() => expect(document.body.textContent).toContain(m['campaigns.event.approved']));
    fireEvent.click(screen.getByRole('tab', { name: m['campaigns.tab.audience'] }));
    await waitFor(() => expect(document.body.textContent).toContain(m['campaigns.audience.leftOut']));
  });
});

describe('Campaign list (M04-06)', () => {
  const list = (locale: Locale = 'en') =>
    renderIn(
      locale,
      <CampaignsList
        items={[summary, { ...summary, id: 'c2', name: 'Republic Day sale', status: 'draft', spent: null, slotId: null }]}
        query={{}}
        views={[{ id: 'v1', name: 'Running WhatsApp', query: { status: 'running', channel: 'whatsapp' }, shared: false, mine: true }]}
        plans={[{ id: 'p1', name: 'FY 2026-27 marketing plan' }]}
        brands={[{ id: 'b1', name: 'Lotus Home' }]}
        canEdit
        grouping="lakh"
      />,
    );

  it('shows the columns, a filter changes the address, a saved view applies its filters', () => {
    list();
    for (const key of ['col.status', 'col.channels', 'col.budget', 'col.spent', 'col.leads', 'col.roi'] as const) expect(screen.getAllByText(en[`campaigns.${key}`]).length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('1,80,000');
    fireEvent.change(screen.getByLabelText(en['campaigns.filter.status']), { target: { value: 'paused' } });
    expect(push).toHaveBeenCalledWith('/campaigns?status=paused');
    fireEvent.change(screen.getByLabelText(en['campaigns.views.label']), { target: { value: 'v1' } });
    expect(push).toHaveBeenCalledWith('/campaigns?status=running&channel=whatsapp');
  });

  it('bulk Pause shows a result per campaign', async () => {
    list();
    // Each row has one box in the table and one on its phone card: tick one of each name.
    for (const name of [/Diwali offer/, /Republic Day sale/]) fireEvent.click(screen.getAllByRole('checkbox').find((el) => name.test(el.getAttribute('aria-label') ?? ''))!);
    fireEvent.click(screen.getAllByRole('button', { name: en['campaigns.bulk.pause'] })[0]!);
    const dialog = await screen.findByRole('dialog', { name: en['campaigns.bulk.resultTitle'] });
    expect(within(dialog).getByText('This campaign’s status does not allow that step.')).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/bulk'))![1].body)).toMatchObject({ action: 'pause' });
  });

  it.each(['ar', 'hi'] as const)('is translated (%s)', (locale) => {
    list(locale);
    expect(screen.getAllByText(MESSAGES[locale]['campaigns.title']).length).toBeGreaterThan(0);
    expect(screen.getAllByText(MESSAGES[locale]['campaigns.status.running']).length).toBeGreaterThan(0);
  });
});

describe('Campaign approval rules (M04-04)', () => {
  it('an Owner saves the rules', async () => {
    renderIn('en', <CampaignApprovalRules rules={{ always: false, maxAudience: 5000, maxBudget: '100000', currency: 'INR', can: { edit: true } }} />);
    fireEvent.click(screen.getByLabelText(en['campaigns.rules.always']));
    fireEvent.click(screen.getByRole('button', { name: en['campaigns.rules.save'] }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/approval-rules') && init?.method === 'PUT')).toBe(true));
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/approval-rules'))!;
    expect(JSON.parse(call[1].body)).toEqual({ always: true, maxAudience: 5000, maxBudget: '100000' });
  });

  it('others see the rules read-only', () => {
    renderIn('en', <CampaignApprovalRules rules={{ always: true, maxAudience: null, maxBudget: null, currency: 'INR', can: { edit: false } }} />);
    expect(screen.getByText(en['campaigns.rules.ownerOnly'])).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en['campaigns.rules.save'] })).toBeNull();
  });
});
