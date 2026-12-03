// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type WhatsAppNumber, WhatsAppNumbersCard } from './whatsapp-numbers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/channels' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const number = (id: string, change: Partial<WhatsAppNumber> = {}): WhatsAppNumber => ({
  id,
  brand: { id: 'b1', name: 'Lotus Home' },
  mode: 'mock',
  businessName: 'Lotus Retail Pvt Ltd',
  wabaId: '102290129340398',
  phoneNumberId: `pn-${id}`,
  displayPhone: '+912255550100',
  displayName: 'Lotus Home',
  displayNameStatus: 'approved',
  displayNameReason: null,
  quality: 'GREEN',
  messagingLimit: 'TIER_10K',
  status: 'connected',
  isDefault: true,
  tokenLast4: 'a1b2',
  health: { state: 'healthy', issues: [], token: 'valid', reason: null, lastCheckedAt: '2026-12-01T08:00:00.000Z', lastWebhookAt: '2026-12-01T09:00:00.000Z' },
  sample: true,
  connectedAt: '2026-11-01T08:00:00.000Z',
  ...change,
});

const props = { brandId: 'b1', brandName: 'Lotus Home', canManage: true, devTools: true, timeZone: 'Asia/Kolkata', onConnected: vi.fn() };

describe('Settings › Channels › WhatsApp numbers (M07-01)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows each number with its health in plain words, and Check now', async () => {
    const yellow = number('n2', { displayPhone: '+912255550101', isDefault: false, quality: 'YELLOW', messagingLimit: 'TIER_1K', health: { state: 'attention', issues: ['quality_medium'], token: 'valid', reason: null, lastCheckedAt: null, lastWebhookAt: null } });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/check') && init?.method === 'POST') return answer(200, number('n1'));
      return answer(200, { items: [number('n1'), yellow, number('n9', { brand: { id: 'b2', name: 'Desert Bloom' }, displayPhone: '+97145550100' })], liveSignup: false });
    });
    renderIn('en', <WhatsAppNumbersCard {...props} />);
    const first = await screen.findByRole('listitem', { name: '+912255550100' });
    expect(within(first).getByText('Healthy')).toBeInTheDocument();
    expect(within(first).getByText('High (green)')).toBeInTheDocument();
    expect(within(first).getByText('10,000 people a day')).toBeInTheDocument();
    expect(within(first).getByText('Working (ends a1b2)')).toBeInTheDocument();
    const second = screen.getByRole('listitem', { name: '+912255550101' });
    expect(within(second).getByText('Needs attention')).toBeInTheDocument();
    expect(within(second).getByText('Quality is medium: people block or report some messages.')).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Make sending number' })).toBeInTheDocument();
    // Another brand's number is not listed here.
    expect(screen.queryByText('+97145550100')).toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/v1/messaging/whatsapp/numbers/n1/check') && (init as RequestInit).method === 'POST')).toBe(true));
  });

  it('connects a number with the mock signup: business, number and name, code', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/signup')) return answer(201, { signupId: 's1', devCode: '123456' });
      if (String(url).endsWith('/signup/s1/verify')) return answer(200, number('n3'));
      return answer(200, { items: [], liveSignup: false });
    });
    renderIn('en', <WhatsAppNumbersCard {...props} />);
    await screen.findByText('No WhatsApp number yet. Connect one with Meta.');
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Meta' }));
    fireEvent.change(screen.getByLabelText(/Business name/), { target: { value: 'Lotus Retail Pvt Ltd' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(screen.getByRole('textbox', { name: /WhatsApp number/ }), { target: { value: '+912255550177' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('123456')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and connect' }));
    await waitFor(() => expect(props.onConnected).toHaveBeenCalled());
    const start = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/signup'))!;
    expect(JSON.parse(String((start[1] as RequestInit).body))).toEqual({ brandId: 'b1', businessName: 'Lotus Retail Pvt Ltd', phone: '+912255550177', displayName: 'Lotus Home' });
  });

  it('read-only: no Connect, Check now or Disconnect; Arabic words', async () => {
    fetchMock.mockImplementation(async () => answer(200, { items: [number('n1')], liveSignup: false }));
    renderIn('ar', <WhatsAppNumbersCard {...props} canManage={false} />);
    expect(await screen.findByText('سليم')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'الربط مع Meta' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'افحص الآن' })).toBeNull();
  });
});
