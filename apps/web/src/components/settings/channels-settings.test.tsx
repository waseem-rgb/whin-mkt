// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type Channel, ChannelsSettings, type SendingDomain } from './channels-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/channels' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const HOST = 'mock-esp.whin-mkt.example';

const records = (domain: string, status: 'verified' | 'missing'): SendingDomain['records'] => [
  { kind: 'spf', type: 'TXT', name: domain, value: `v=spf1 include:spf.${HOST} ~all`, required: true, status, found: [] },
  { kind: 'dkim', type: 'CNAME', name: `whin1._domainkey.${domain}`, value: `whin1.dkim.${HOST}`, required: true, status, found: [] },
  { kind: 'return_path', type: 'CNAME', name: `bounces.${domain}`, value: `return.${HOST}`, required: true, status, found: [] },
  { kind: 'dmarc', type: 'TXT', name: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domain}`, required: true, status, found: [] },
];
const steps = [50, 100, 200, 400, 800, 1500, 3000].map((limit, index) => ({ day: index + 1, limit }));

const config = (id: string, sandbox: boolean): NonNullable<Channel['config']> => ({
  id,
  provider: 'mock',
  mode: 'mock',
  settings: {},
  secretLast4: null,
  hasWebhookSecret: true,
  webhookUrl: `http://localhost:4220/v1/email/webhooks/${id}`,
  status: 'connected',
  statusReason: 'connected_mock',
  lastTestedAt: '2026-11-28T08:00:00.000Z',
  perSecond: 10,
  perDay: 10000,
  ipMode: 'shared',
  sandbox,
  supportsDedicatedIp: false,
  updatedAt: '2026-11-28T08:00:00.000Z',
});

const home: Channel = {
  brand: { id: 'b1', name: 'Lotus Home' },
  config: config('c1', false),
  domains: [
    {
      id: 'd1',
      domain: 'mail.lotus-home.example',
      status: 'verified',
      records: records('mail.lotus-home.example', 'verified'),
      lastCheckedAt: '2026-12-03T06:00:00.000Z',
      verifiedAt: '2026-11-28T06:00:00.000Z',
      warmup: true,
      warmupPlan: { active: true, day: 6, suggestedToday: 1500, finished: false, steps },
      mockDnsAvailable: true,
    },
  ],
  limits: { perSecond: 10, perDay: 1500, warmupCeiling: 1500 },
};
const kidsDomain: SendingDomain = {
  id: 'd2',
  domain: 'mail.lotus-kids.example',
  status: 'pending',
  records: records('mail.lotus-kids.example', 'missing'),
  lastCheckedAt: null,
  verifiedAt: null,
  warmup: true,
  warmupPlan: { active: true, day: null, suggestedToday: null, finished: false, steps },
  mockDnsAvailable: true,
};
const kids: Channel = { brand: { id: 'b2', name: 'Lotus Kids' }, config: config('c2', true), domains: [kidsDomain], limits: { perSecond: 10, perDay: 10000, warmupCeiling: null } };

const base = { canManage: true, canSend: true, devTools: true, timeZone: 'Asia/Kolkata', numberFormat: 'lakh' as const };

describe('Settings › Channels (M06-06, M06-01)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('/events') ? answer(200, { items: [] }) : answer(404, {})));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('provider card: test provider, connected, limits and the event address', () => {
    renderIn('en', <ChannelsSettings {...base} channels={[home, kids]} />);
    expect(screen.getAllByText('Mock provider (this computer)')[0]!).toBeInTheDocument();
    expect(screen.getAllByText('Connected').length).toBeGreaterThan(0);
    expect(screen.getByText('http://localhost:4220/v1/email/webhooks/c1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a test email' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simulate an event' })).toBeInTheDocument();
  });

  it('DNS records with copy buttons; Check now asks the API and shows the new status', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderIn('en', <ChannelsSettings {...base} channels={[kids]} />);
    const block = screen.getByRole('region', { name: 'mail.lotus-kids.example' });
    expect(within(block).getByText('Not verified')).toBeInTheDocument();
    expect(within(block).getAllByText('Missing').length).toBeGreaterThanOrEqual(4);
    fireEvent.click(within(block).getAllByRole('button', { name: 'Copy value of DKIM' })[0]!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`whin1.dkim.${HOST}`));

    const verified: Channel = { ...kids, domains: [{ ...kidsDomain, status: 'verified', records: records('mail.lotus-kids.example', 'verified'), lastCheckedAt: '2026-12-03T07:00:00.000Z' }] };
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/v1/email/domains/d2/check') ? answer(200, verified) : answer(200, { items: [] })));
    fireEvent.click(within(block).getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'mail.lotus-kids.example' })).getByText('Verified')).toBeInTheDocument());
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/check'))!;
    expect((call[1] as RequestInit).method).toBe('POST');
  });

  it('sandbox banner when sandbox is on; blocked banner when sandbox is off and nothing is verified', () => {
    const { unmount } = renderIn('en', <ChannelsSettings {...base} channels={[kids]} />);
    expect(screen.getAllByText('Sandbox').length).toBeGreaterThan(0);
    expect(screen.getByText(/Only your own team can receive emails from Lotus Kids/)).toBeInTheDocument();
    unmount();
    renderIn('en', <ChannelsSettings {...base} channels={[{ ...kids, config: config('c2', false) }]} />);
    expect(screen.getByText('Sending blocked')).toBeInTheDocument();
  });

  it('warm-up plan: today is day 6 with its limit and the ladder marks today', () => {
    renderIn('en', <ChannelsSettings {...base} channels={[home]} />);
    expect(screen.getByText(/Today is day 6: up to 1,500 emails\./)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Warm-up steps' });
    const row = within(table).getByText('Day 6').closest('tr')!;
    expect(within(row).getByText('Today')).toBeInTheDocument();
  });

  it('read-only: no Set up, Edit, Check now or warm-up switch', () => {
    renderIn('en', <ChannelsSettings {...base} canManage={false} canSend={false} channels={[home]} />);
    expect(screen.getByText(/Only Owners and Marketing managers change it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Warm up this domain' })).toBeNull();
  });

  it.each([
    ['ar', 'إضافة إلى DNS التجريبي', 'خطة الإحماء'],
    ['hi', 'टेस्ट DNS में जोड़ें', 'वार्म-अप योजना'],
    ['en', 'Add to mock DNS', 'Warm-up plan'],
  ] as const)('renders in %s', (locale, mockDns, warmup) => {
    renderIn(locale, <ChannelsSettings {...base} channels={[kids]} />);
    expect(screen.getByRole('button', { name: mockDns })).toBeInTheDocument();
    expect(screen.getByText(warmup)).toBeInTheDocument();
  });
});
