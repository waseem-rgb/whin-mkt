// @vitest-environment jsdom
// M03-05, M03-06: the Strategist's draft review (AI chip, seasons with approximate dates, Use /
// Dismiss), pacing alerts with the suggested fix, and the header bell — in English, Arabic and Hindi.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { NoticesBell } from '../notices-bell';
import { type Pacing, PacingAlerts } from '../spend/pacing';
import { WhinUiProviders } from '../whin-ui-providers';
import { PlanDraftAi, type PlanDraftView } from './plan-draft-ai';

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
afterEach(() => vi.unstubAllGlobals());

const draft: PlanDraftView = {
  id: 'd1',
  status: 'proposed',
  request: { goal: { metric: 'leads', target: '300' }, budget: '60000', currency: 'AED', startsOn: '2027-01-01', endsOn: '2027-03-31', country: 'AE', brandName: null },
  draft: {
    name: 'Q1 2027: 300 showroom leads',
    channelMix: [{ channel: 'ads', percent: '50' }, { channel: 'whatsapp', percent: '50' }],
    lines: [{ period: 'Q1', campaignName: 'Ramadan evenings', channel: 'ads', amount: '30000' }, { period: 'Q1', campaignName: 'Ramadan evenings', channel: 'whatsapp', amount: '30000' }],
    campaigns: [{ name: 'Ramadan evenings', startsOn: '2027-02-01', endsOn: '2027-03-09', channels: ['ads', 'whatsapp'], season: 'ramadan' }],
    calendar: [{ weekOf: '2027-02-01', campaigns: ['Ramadan evenings'] }],
    expectedResults: [{ metric: 'leads', low: '260', high: '330', reason: 'Last year ads brought a lead per AED 190.' }],
    seasonsUsed: ['ramadan'],
  },
  explanation: 'Ads and WhatsApp around Ramadan evenings.',
  confidence: '0.78',
  reasons: ['Past plans: ads gave the lowest cost per lead.'],
  seasons: [
    { id: 'ramadan', name: 'Ramadan', kind: 'season', startsOn: '2027-02-08', endsOn: '2027-03-09', approximate: true, used: true },
    { id: 'new-year', name: 'New Year', kind: 'holiday', startsOn: '2027-01-01', endsOn: '2027-01-01', approximate: false, used: false },
  ],
  warnings: [{ code: 'no_history' }],
};

describe('M03-05 the draft review', () => {
  it('English: AI chip with confidence and reasons, mix, expected results, seasons (approximate labelled); Use creates the plan', async () => {
    const fetchMock = vi.fn(async () => answer(200, { planId: 'p9' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PlanDraftAi currency="AED" country="AE" brands={[]} brandRequired={false} grouping="international" initial={draft} />);
    expect(screen.getByText('Plan draft · Strategist agent')).toBeTruthy();
    expect(document.body.textContent).toContain('78');
    expect(screen.getByText('Past plans: ads gave the lowest cost per lead.')).toBeTruthy();
    expect(screen.getByText(/rough estimate/)).toBeTruthy();
    expect(screen.getByText('260 to 330')).toBeTruthy();
    expect(screen.getByText('Approximate date')).toBeTruthy();
    expect(screen.getByText('Planned around')).toBeTruthy();
    expect(screen.getByText('Not used')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Use this draft/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/plans/drafts/d1/use', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/plan/p9'));
  });

  it('Replan with AI: starts from the old plan and its note; Use sends replacePlanId (the old plan is archived)', async () => {
    const replacing = { id: 'old1', name: 'Q1 2027: 300 leads', metric: 'leads', target: '300', budget: '800000', periodType: 'quarter', startsOn: '2027-01-01', endsOn: '2027-03-31', brandId: null, note: 'reduce budget , keep it within 500000' };
    const { unmount } = renderIn('en', <PlanDraftAi currency="INR" country="IN" brands={[]} brandRequired={false} grouping="lakh" replacing={replacing} />);
    expect(screen.getByRole('note').textContent).toContain('Replanning “Q1 2027: 300 leads”');
    expect((screen.getByLabelText(/Budget/) as HTMLInputElement).value).toBe('800000');
    expect((screen.getByLabelText(/Notes for the agent/) as HTMLTextAreaElement).value).toContain('reduce budget , keep it within 500000');
    unmount();
    const fetchMock = vi.fn(async () => answer(200, { planId: 'p9', replaced: 'old1' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PlanDraftAi currency="AED" country="AE" brands={[]} brandRequired={false} grouping="international" initial={draft} replacing={replacing} />);
    fireEvent.click(screen.getByRole('button', { name: /Use this draft/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ replacePlanId: 'old1' });
  });

  it('Dismiss creates nothing and goes back to the form', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...draft, status: 'dismissed' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PlanDraftAi currency="AED" country="AE" brands={[]} brandRequired={false} grouping="international" initial={draft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Draft the plan/ })).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/plans/drafts/d1/dismiss', expect.anything());
  });

  it('Arabic and Hindi', () => {
    const { unmount } = renderIn('ar', <PlanDraftAi currency="AED" country="AE" brands={[]} brandRequired={false} grouping="international" initial={draft} />);
    expect(screen.getByText('مسودة خطة · وكيل الاستراتيجية')).toBeTruthy();
    expect(screen.getByText('تاريخ تقريبي')).toBeTruthy();
    expect(screen.getByRole('button', { name: /استخدم هذه المسودة/ })).toBeTruthy();
    unmount();
    renderIn('hi', <PlanDraftAi currency="INR" country="IN" brands={[]} brandRequired={false} grouping="lakh" />);
    expect(screen.getByRole('button', { name: /प्लान का ड्राफ़्ट बनाएँ/ })).toBeTruthy();
  });
});

const pacing: Pacing = {
  planId: 'p1',
  currency: 'INR',
  asOf: '2026-12-02',
  status: 'approved',
  lines: [],
  alerts: [
    { id: 'a1', planId: 'p1', planName: 'FY plan', slotId: 's1', level: 'over_forecast', period: 'Q3', campaignName: 'Diwali offer', channel: 'whatsapp', budget: '200000', used: '151250.5', forecast: '220880.73', currency: 'INR', status: 'open', inboxRequestId: 'r1' },
    { id: 'a2', planId: 'p1', planName: 'FY plan', slotId: 's2', level: 'used_80', period: 'Q3', campaignName: 'Diwali offer', channel: 'email', budget: '150000', used: '127500', forecast: '147054', currency: 'INR', status: 'acknowledged', inboxRequestId: 'r2' },
  ],
  suggestions: [
    {
      id: 'g1',
      alertId: 'a1',
      agent: 'strategist',
      agentName: 'Strategist agent',
      proposed: { amount: '21000', fromLabel: 'Republic Day sale · ads · Q4', toLabel: 'Diwali offer · whatsapp · Q3' },
      confidence: '0.80',
      reasons: [{ code: 'pacing_change_request', params: {} }],
      status: 'proposed',
      finalValue: null,
      undoSecondsLeft: 0,
    },
  ],
  pendingChange: false,
};

describe('M03-06 pacing alerts and the bell', () => {
  it('English: alerts in lakh grouping, the suggested fix; Accept opens a change request', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...pacing.suggestions[0], status: 'accepted', undoSecondsLeft: 30 }));
    vi.stubGlobal('fetch', fetchMock);
    const changed = vi.fn();
    renderIn('en', <PacingAlerts pacing={pacing} grouping="lakh" onChanged={changed} />);
    expect(document.body.textContent).toContain('INR 2,20,880.73');
    expect(screen.getByText('Acknowledged')).toBeTruthy();
    expect(screen.getByText(/Move INR 21,000.00 from Republic Day sale/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.en['copilot.chip.why'] }));
    expect(screen.getByText(/accepting opens a change request/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai/suggestions/g1/accept', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('Arabic alerts, and the bell with its count', async () => {
    const { unmount } = renderIn('ar', <PacingAlerts pacing={pacing} grouping="international" onChanged={() => undefined} />);
    expect(screen.getByText('تنبيهات وتيرة الإنفاق')).toBeTruthy();
    expect(screen.getByText('إصلاح مقترح · وكيل الاستراتيجية')).toBeTruthy();
    unmount();
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { count: 1, items: pacing.alerts })));
    renderIn('en', <NoticesBell grouping="lakh" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications (1)' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Notifications (1)' }));
    expect(screen.getByText('FY plan: Diwali offer · WhatsApp · Q3')).toBeTruthy();
  });
});
