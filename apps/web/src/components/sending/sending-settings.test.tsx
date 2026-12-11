// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import type { LiveSendingAnswer } from './live-sending-card';
import { SendingSettings } from './sending-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/sending' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const off: LiveSendingAnswer = { liveSending: false, changedBy: null, changedAt: null, pilot: false, canChange: true };

describe('Settings › Sending: Live sending (M20-01)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Live sending', 'Off'],
    ['ar', 'الإرسال الفعلي', 'متوقف'],
    ['hi', 'लाइव भेजना', 'बंद'],
  ] as const)('shows the switch off by default (%s)', (locale, title, status) => {
    renderIn(locale, <SendingSettings live={off} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(status)).toBeInTheDocument();
  });

  it('switching on asks for the company name, then sends it', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ...off, liveSending: true, changedBy: 'Asha', changedAt: '2026-12-11T05:00:00Z' }));
    renderIn('en', <SendingSettings live={off} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch live sending on' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === 'Switch live sending on')!;
    fireEvent.click(confirm);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Lotus Retail' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/sending/live');
    expect(JSON.parse(String(init.body))).toEqual({ on: true, confirm: 'Lotus Retail' });
    expect(await screen.findByText('On')).toBeInTheDocument();
  });

  it('people other than Owners only read it; a pilot site says it stays off', () => {
    renderIn('en', <SendingSettings live={{ ...off, canChange: false, pilot: true }} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    expect(screen.queryByRole('button', { name: 'Switch live sending on' })).toBeNull();
    expect(screen.getByText(/This is a test site/)).toBeInTheDocument();
  });
});
