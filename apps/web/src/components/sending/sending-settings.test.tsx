// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import type { LiveSendingAnswer } from './live-sending-card';
import { ContactSendingCard } from './contact-sending-card';
import type { SendRulesAnswer } from './send-rules-card';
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
    renderIn(locale, <SendingSettings live={off} rules={null} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(status)).toBeInTheDocument();
  });

  it('switching on asks for the company name, then sends it', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ...off, liveSending: true, changedBy: 'Asha', changedAt: '2026-12-11T05:00:00Z' }));
    renderIn('en', <SendingSettings live={off} rules={null} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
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
    renderIn('en', <SendingSettings live={{ ...off, canChange: false, pilot: true }} rules={null} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    expect(screen.queryByRole('button', { name: 'Switch live sending on' })).toBeNull();
    expect(screen.getByText(/This is a test site/)).toBeInTheDocument();
  });
});

const rulesAnswer: SendRulesAnswer = {
  rules: { enabled: false, perDay: 3, perWeek: 10, channelPerDay: {}, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 },
  saved: false,
  changedBy: null,
  changedAt: null,
  recommended: { enabled: false, perDay: 3, perWeek: 10, channelPerDay: {}, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 },
  canChange: true,
  stats: { days: 7, allow: 12, defer: 2, block: 3, byCode: [{ code: 'governor_cap_day', count: 3 }, { code: 'governor_quiet_hours', count: 2 }] },
};

describe('Settings › Sending: Send rules (M20-11)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Send rules', 'Over the 24-hour cap'],
    ['ar', 'قواعد الإرسال', 'تجاوز حد 24 ساعة'],
    ['hi', 'भेजने के नियम', '24 घंटे की सीमा से ज़्यादा'],
  ] as const)('shows the recommended rules, off, and the last 7 days of decisions (%s)', (locale, title, reason) => {
    renderIn(locale, <SendingSettings live={off} rules={rulesAnswer} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  it('switches the rules on with a cap of 1 a day and saves them', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ...rulesAnswer, saved: true, rules: { ...rulesAnswer.rules, enabled: true, perDay: 1 } }));
    renderIn('en', <SendingSettings live={off} rules={rulesAnswer} companyName="Lotus Retail" timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByLabelText('Use the caps and quiet hours'));
    fireEvent.change(screen.getByLabelText('Marketing messages per person in 24 hours'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save send rules' }));
    expect(await screen.findByText('Enter a whole number.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Marketing messages per person in 24 hours'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save send rules' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/sending/rules');
    expect(JSON.parse(String(init.body))).toMatchObject({ enabled: true, perDay: 1, perWeek: 10, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 });
  });

  it('a contact profile shows the week against the cap and saves the person’s time zone', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { enabled: true, timeZone: 'Asia/Dubai', day: 1, week: 4, perDay: 3, perWeek: 10 }));
    renderIn('en', <ContactSendingCard contactId="c1" initial={{ enabled: true, timeZone: null, day: 1, week: 4, perDay: 3, perWeek: 10 }} canEdit companyTimeZone="Asia/Kolkata" />);
    expect(screen.getByText('4 of 10')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Their time zone'), { target: { value: 'Asia/Dubai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save time zone' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/v1/sending/people/c1/time-zone');
    expect(await screen.findByText('Asia/Dubai')).toBeInTheDocument();
  });
});
