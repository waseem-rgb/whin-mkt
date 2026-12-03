// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type MessagingBrand, type MessagingProviderView, MessagingSettings } from './messaging-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/channels' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mockSms = (id: string, role: 'primary' | 'failover'): MessagingProviderView => ({
  id,
  role,
  provider: 'mock',
  mode: 'mock',
  settings: {},
  secretLast4: null,
  webhookUrl: `http://localhost:4220/v1/messaging/webhooks/${id}`,
  status: 'connected',
  statusReason: null,
  lastTestedAt: '2026-12-01T08:00:00.000Z',
  rates: [{ country: 'IN', category: 'promotional', price: '0.1800', currency: 'INR' }],
  updatedAt: '2026-12-01T08:00:00.000Z',
});

const home: MessagingBrand = {
  brand: { id: 'b1', name: 'Lotus Home' },
  country: 'IN',
  whatsapp: { sender: { displayNumber: '+912255550100' }, primary: null, failover: null },
  sms: { sender: { senderId: 'LOTUSH', dltEntityId: '1101000000000012345', dltHeaderId: '1105000000000067890' }, primary: mockSms('p1', 'primary'), failover: null },
};

const base = { brands: [home], canManage: true, canSend: true, devTools: true, timeZone: 'Asia/Kolkata' };

describe('Settings › Channels › WhatsApp and SMS (M07-09)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('/messages') ? answer(200, { items: [] }) : answer(404, {})));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('SMS: DLT sender, primary provider with its webhook, rates as decimal text, set up a failover', () => {
    renderIn('en', <MessagingSettings {...base} channel="sms" />);
    expect(screen.getAllByText('LOTUSH').length).toBeGreaterThan(0);
    expect(screen.getByText('1101000000000012345')).toBeInTheDocument();
    const primary = screen.getByRole('region', { name: 'Main provider' });
    expect(within(primary).getByText('Connected')).toBeInTheDocument();
    expect(within(primary).getByText('http://localhost:4220/v1/messaging/webhooks/p1')).toBeInTheDocument();
    expect(screen.getAllByText('0.1800 INR').length).toBeGreaterThan(0);
    const failover = screen.getByRole('region', { name: 'Backup provider (failover)' });
    expect(within(failover).getByRole('button', { name: 'Set up' })).toBeInTheDocument();
  });

  it('test send: shows a guard block with its reason and sends nothing', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/test-send')
        ? answer(200, {
            messageId: 'm1',
            status: 'blocked',
            compliance: { decision: 'block', reasons: [{ code: 'dnd_registered', outcome: 'block', message: 'This number is on the do-not-disturb register.' }] },
            failover: false,
            failure: null,
            cost: null,
            attempts: [],
          })
        : answer(200, { items: [] }),
    );
    renderIn('en', <MessagingSettings {...base} channel="sms" />);
    fireEvent.change(screen.getByLabelText(/Phone number/), { target: { value: '+919820174218' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^Message/ }), { target: { value: 'Sale this weekend' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    await waitFor(() => expect(screen.getByText('Blocked by the Compliance guard. Nothing was sent.')).toBeInTheDocument());
    expect(screen.getByText('This number is on the do-not-disturb register.')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/test-send'))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toMatchObject({ phone: '+919820174218', category: 'transactional', text: 'Sale this weekend' });
  });

  it('read-only: no Set up, Edit or test send', () => {
    renderIn('en', <MessagingSettings {...base} canManage={false} canSend={false} channel="sms" />);
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit sender' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send test' })).toBeNull();
  });

  it('Arabic: right-to-left text in Arabic', () => {
    renderIn('ar', <MessagingSettings {...base} channel="whatsapp" />);
    expect(screen.getByText('المرسل')).toBeInTheDocument();
    expect(screen.getByText('+912255550100')).toBeInTheDocument();
  });
});
