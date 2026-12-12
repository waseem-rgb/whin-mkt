// @vitest-environment jsdom
// M04-05: the A/B tests tab — results with the significance note in EN / AR / HI (mock results
// labelled, the recorded send to the rest), creating a test (shared parts once, the tested part per
// variant, the split total live, no "opened" on WhatsApp), the server's refusals shown, picking the
// winner, and a Viewer reading only.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { AbTest, AbTestsPage } from '@/lib/campaigns';
import { WhinUiProviders } from '../whin-ui-providers';
import { CampaignAbTests, evenShares, shareTotal } from './campaign-ab-tests';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => '/campaigns/c1' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = MESSAGES.en;
const fill = (text: string, values: Record<string, string>) => Object.entries(values).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, v), text);
const all = { edit: true, schedule: false, unschedule: false, cancel: true, results: true, pick: true };
const none = { edit: false, schedule: false, unschedule: false, cancel: false, results: false, pick: false };

const finished: AbTest = {
  id: 't1',
  campaignId: 'c1',
  name: 'Gift guide subject line',
  delivery: 'practice',
  method: 'fixed',
  plannedPerVariant: null,
  assessment: null,
  guardrail: null,
  factors: null,
  bandit: false,
  banditSteps: null,
  variable: 'subject',
  channel: 'email',
  activity: { id: 'a1', name: 'Diwali gift guide email', type: 'email' },
  metric: 'open',
  testPercent: '20',
  waitHours: 4,
  fallback: 'ask_person',
  startsAt: '2026-11-08T09:00',
  lastSendAt: '2026-11-08T09:00',
  decideAt: '2026-11-08T13:00',
  status: 'completed',
  audience: 350000,
  groups: { test: 70000, perVariant: [35000, 35000], rest: 280000 },
  variants: [
    { label: 'A', share: '50', subject: 'Your Diwali gift guide is here', content: 'Gifts for everyone.', offer: '', sendAt: null, plannedSize: 35000, result: { label: 'A', sent: 35000, opens: 7700, clicks: 1400, orders: 300, rate: '22.0', openRate: '22.0', clickRate: '4.0', orderRate: '0.9' } },
    { label: 'B', share: '50', subject: 'Diwali gifts under INR 999', content: 'Gifts for everyone.', offer: '', sendAt: null, plannedSize: 35000, result: { label: 'B', sent: 35000, opens: 11200, clicks: 2100, orders: 500, rate: '32.0', openRate: '32.0', clickRate: '6.0', orderRate: '1.4' } },
  ],
  results: { source: 'mock', at: '2026-11-08T03:30:00Z' },
  analysis: { kind: 'winner', leader: 'B', p: 0.000001, test: 'z', overallP: 0.000001 },
  winner: { label: 'B', reason: 'significant', p: 0.000001, decidedAt: '2026-11-08T07:30:00Z', by: null },
  restStep: { at: '2026-11-08T13:00', count: 280000, recorded: true },
  inboxRequestId: null,
  sample: true,
  createdBy: 'Arjun Mehta',
  updatedAt: '2026-11-08T07:30:00Z',
  can: { ...none, edit: false },
};
const running: AbTest = {
  ...finished,
  id: 't2',
  name: 'WhatsApp offer',
  variable: 'offer',
  channel: 'whatsapp',
  activity: null,
  metric: 'click',
  status: 'running',
  variants: [
    { label: 'A', share: '50', subject: '', content: 'Diwali at Lotus Home. Reply STOP to opt out.', offer: 'Up to 30% off', sendAt: null, plannedSize: 630, result: { label: 'A', sent: 630, opens: null, clicks: 41, orders: 6, rate: '6.5', openRate: null, clickRate: '6.5', orderRate: '1.0' } },
    { label: 'B', share: '50', subject: '', content: 'Diwali at Lotus Home. Reply STOP to opt out.', offer: 'Free design visit', sendAt: null, plannedSize: 630, result: { label: 'B', sent: 630, opens: null, clicks: 29, orders: 4, rate: '4.6', openRate: null, clickRate: '4.6', orderRate: '0.6' } },
  ],
  analysis: { kind: 'too_early', leader: 'A', needMore: 164000, p: 0.14, test: 'z', overallP: 0.14 },
  winner: null,
  restStep: null,
  can: all,
};
const page = (items: AbTest[], create = true): AbTestsPage => ({
  timeZone: 'Asia/Kolkata',
  today: '2026-12-02',
  country: 'IN',
  numberFormat: 'lakh',
  campaign: { id: 'c1', name: 'Diwali offer', status: 'running', channels: ['email', 'whatsapp'], startsOn: '2026-11-01', endsOn: '2026-12-15' },
  activities: [{ id: 'a1', name: 'Diwali gift guide email', type: 'email', startsAt: '2026-12-05T10:00' }],
  items,
  can: { create },
});

let fetchMock: ReturnType<typeof vi.fn>;
let current: AbTestsPage;
beforeEach(() => {
  current = page([finished, running]);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/ab-tests') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.name === 'Quiet') {
        return answer(400, { error: { code: 'validation_failed', message: 'Check the fields.', fields: [{ field: 'startsAt', code: 'ab_quiet_hours', message: 'This time is outside the hours promotional messages may go out in this country.' }], details: { quietHours: [{ label: null, message: 'Promotional messages may only go out between 10:00 and 21:00.' }] } } });
      }
      return answer(201, { ...running, id: 't3', status: 'draft', reapproval: true });
    }
    if (url.endsWith('/winner')) return answer(200, { ...running, status: 'completed' });
    if (url.endsWith('/ab-tests')) return answer(200, current);
    return answer(200, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('A/B test helpers (M04-05)', () => {
  it('splits evenly to exactly 100 % and totals shares in tenths', () => {
    expect(evenShares(2)).toEqual(['50', '50']);
    expect(evenShares(3)).toEqual(['33.3', '33.3', '33.4']);
    expect(shareTotal(evenShares(3))).toBe(1000);
    expect(shareTotal(['33.33', '66.67'])).toBeNull();
  });
});

describe('A/B tests tab (M04-05)', () => {
  it.each(['en', 'ar', 'hi'] as const)('shows the results with the significance note, mock results labelled and the recorded send (%s)', async (locale) => {
    const m = MESSAGES[locale];
    renderIn(locale, <CampaignAbTests campaignId="c1" />);
    expect(await screen.findByText('Gift guide subject line')).toBeInTheDocument();
    expect(screen.getByText(m['campaigns.ab.mockBanner'])).toBeInTheDocument();
    expect(screen.getByText(fill(m['campaigns.ab.note.winner'], { label: 'B' }))).toBeInTheDocument();
    expect(screen.getByText(fill(m['campaigns.ab.note.tooEarly'], { label: 'A', n: '1,64,000' }))).toBeInTheDocument();
    expect(screen.getAllByText(m['campaigns.ab.source.mock']).length).toBe(2);
    expect(screen.getByText(fill(m['campaigns.ab.rate.open'], { rate: '32.0' }))).toBeInTheDocument();
    expect(screen.getByText(m['campaigns.ab.recorded'])).toBeInTheDocument();
    expect(document.body.textContent).toContain('2,80,000');
    expect(screen.getAllByText(m['campaigns.ab.winner']).length).toBeGreaterThan(0);
    // WhatsApp: no "opened" figure.
    const offer = screen.getByRole('list', { name: fill(m['campaigns.ab.resultsLabel'], { name: 'WhatsApp offer' }) });
    expect(within(offer).queryByText(new RegExp(fill(m['campaigns.ab.fig.opened'], { n: '' }).trim()))).toBeNull();
  });

  it('creates a test: shared message once, a subject per variant, the split total live, no "opened" on WhatsApp', async () => {
    renderIn('en', <CampaignAbTests campaignId="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: en['campaigns.ab.add'] }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.ab.field.name'], { exact: false }), { target: { value: 'Winter subject' } });
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.ab.field.content'], { exact: false }), { target: { value: 'Our winter range. Unsubscribe any time.' } });
    fireEvent.change(within(sheet).getByLabelText(fill(en['campaigns.ab.field.subjectOf'], { label: 'A' }), { exact: false }), { target: { value: 'Winter offers' } });
    fireEvent.change(within(sheet).getByLabelText(fill(en['campaigns.ab.field.subjectOf'], { label: 'B' }), { exact: false }), { target: { value: 'Your winter picks' } });
    fireEvent.change(within(sheet).getByLabelText(fill(en['campaigns.ab.field.share'], { label: 'A' }), { exact: false }), { target: { value: '60' } });
    expect(within(sheet).getByText(fill(en['campaigns.ab.splitTotal'], { total: '110' }))).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: en['campaigns.ab.splitEvenly'] }));
    expect(within(sheet).getByText(fill(en['campaigns.ab.splitTotal'], { total: '100' }))).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: en['campaigns.ab.save'] }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/ab-tests') && init?.method === 'POST')).toBe(true));
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/ab-tests') && init?.method === 'POST')![1].body));
    expect(sent).toMatchObject({ name: 'Winter subject', variable: 'subject', channel: 'email', metric: 'open', testPercent: '20', waitHours: 4, fallback: 'ask_person', startsAt: '2026-12-03T11:00' });
    expect(sent.variants).toEqual([
      { share: '50', subject: 'Winter offers', content: 'Our winter range. Unsubscribe any time.', offer: '', sendAt: null },
      { share: '50', subject: 'Your winter picks', content: 'Our winter range. Unsubscribe any time.', offer: '', sendAt: null },
    ]);
    // The campaign was approved: the toast says it goes back for approval.
    expect(await screen.findByText(new RegExp(en['campaigns.ab.toast.reapproval'].slice(0, 30)))).toBeInTheDocument();
  });

  it('WhatsApp: no subject and no "opened"; quiet hours refused with the country rule shown', async () => {
    renderIn('en', <CampaignAbTests campaignId="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: en['campaigns.ab.add'] }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.ab.field.channel'], { exact: false }), { target: { value: 'whatsapp' } });
    const metric = within(sheet).getByLabelText(en['campaigns.ab.field.metric'], { exact: false }) as HTMLSelectElement;
    expect(metric.value).toBe('click');
    expect((within(metric).getByRole('option', { name: en['campaigns.ab.metric.open'] }) as HTMLOptionElement).disabled).toBe(true);
    expect(within(sheet).getByText(en['campaigns.ab.noOpens'])).toBeInTheDocument();
    const variable = within(sheet).getByLabelText(en['campaigns.ab.field.variable'], { exact: false }) as HTMLSelectElement;
    expect(variable.value).toBe('content');
    fireEvent.change(within(sheet).getByLabelText(en['campaigns.ab.field.name'], { exact: false }), { target: { value: 'Quiet' } });
    fireEvent.click(within(sheet).getByRole('button', { name: en['campaigns.ab.save'] }));
    expect(await within(sheet).findByText('Promotional messages may only go out between 10:00 and 21:00.')).toBeInTheDocument();
    expect(within(sheet).getByText('This time is outside the hours promotional messages may go out in this country.')).toBeInTheDocument();
  });

  it('picks the winner now (the leader is offered first)', async () => {
    renderIn('en', <CampaignAbTests campaignId="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: en['campaigns.ab.pickNow'] }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText(en['campaigns.ab.field.winner'], { exact: false }) as HTMLSelectElement).value).toBe('A');
    fireEvent.click(within(dialog).getByRole('button', { name: fill(en['campaigns.ab.pickConfirm'], { label: 'A' }) }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/ab-tests/t2/winner'))).toBe(true));
    expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/winner'))![1].body))).toEqual({ label: 'A' });
  });

  it('a Viewer reads only: no New, Edit, Schedule, results, pick or cancel', async () => {
    current = page([finished, { ...running, can: none }], false);
    renderIn('en', <CampaignAbTests campaignId="c1" />);
    expect(await screen.findByText('WhatsApp offer')).toBeInTheDocument();
    for (const key of ['campaigns.ab.add', 'campaigns.ab.edit', 'campaigns.ab.schedule', 'campaigns.ab.enterResults', 'campaigns.ab.pickNow', 'campaigns.ab.cancelTest'] as const) {
      expect(screen.queryByRole('button', { name: en[key] })).toBeNull();
    }
    fireEvent.click(screen.getAllByRole('button', { name: en['campaigns.ab.view'] })[1]!);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryByRole('button', { name: en['campaigns.ab.save'] })).toBeNull();
  });
});
