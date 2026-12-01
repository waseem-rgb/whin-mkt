// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type Connection, IntegrationsSettings } from './integrations-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/integrations' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const finance: Connection = {
  system: 'finance',
  id: '11111111-1111-4111-8111-111111111111',
  mode: 'mock',
  baseUrl: 'http://localhost:4000',
  apiKeyLast4: 'WXYZ',
  hasWebhookSecret: true,
  webhookUrl: 'http://localhost:4200/v1/integrations/finance/webhooks?connection=11111111-1111-4111-8111-111111111111',
  status: 'connected',
  statusReason: null,
  statusMessage: null,
  lastTestedAt: '2026-12-01T08:00:00.000Z',
  lastSyncedAt: '2026-12-01T08:05:00.000Z',
  lastSyncCounts: { purchaseOrders: 3, bills: 4, cardSpend: 5, invoices: 6, payments: 4 },
  totalCounts: { purchaseOrders: 3, bills: 4, cardSpend: 5, invoices: 6, payments: 4 },
  eventsReceived: 2,
  lastEventAt: '2026-12-01T08:06:00.000Z',
  updatedAt: '2026-12-01T08:06:00.000Z',
};
const crm: Connection = {
  ...finance,
  system: 'crm',
  id: null,
  baseUrl: null,
  apiKeyLast4: null,
  hasWebhookSecret: false,
  webhookUrl: null,
  status: 'not_connected',
  lastTestedAt: null,
  lastSyncedAt: null,
  lastSyncCounts: {},
  totalCounts: {},
  eventsReceived: 0,
  lastEventAt: null,
};

describe('Settings → Integrations (M00-10)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('one card per system: status word, mode, masked key, last sync counts', () => {
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    const financeCard = screen.getByRole('heading', { name: 'WHIN-Finance' }).closest('section')!;
    expect(within(financeCard).getByText('Connected')).toBeInTheDocument();
    expect(within(financeCard).getByText('Mock (sample data)')).toBeInTheDocument();
    expect(within(financeCard).getByText('•••• WXYZ')).toBeInTheDocument();
    expect(within(financeCard).getByText('Card spend')).toBeInTheDocument();
    expect(within(financeCard).getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
    const crmCard = screen.getByRole('heading', { name: 'WHIN-CRM' }).closest('section')!;
    expect(within(crmCard).getByText('Not connected')).toBeInTheDocument();
    expect(within(crmCard).getByText('Not set')).toBeInTheDocument();
    // Not saved yet: only "Set up".
    expect(within(crmCard).getByRole('button', { name: 'Set up' })).toBeInTheDocument();
    expect(within(crmCard).queryByRole('button', { name: 'Test' })).toBeNull();
  });

  it('Test shows the result with its reason and turns the chip to Failed', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, {
        ok: false,
        reason: 'credential_rejected',
        message: 'The API key was refused. Check it, or make a new key in the other system.',
        connection: { ...finance, status: 'failed', statusReason: 'credential_rejected', statusMessage: 'The API key was refused. Check it, or make a new key in the other system.' },
      }),
    );
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    const financeCard = screen.getByRole('heading', { name: 'WHIN-Finance' }).closest('section')!;
    fireEvent.click(within(financeCard).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(within(financeCard).getByText('Failed')).toBeInTheDocument());
    expect(within(financeCard).getAllByText(/The API key was refused/).length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/integrations/finance/test');
  });

  it('the key is write-only: saving sends it, the form never shows the saved one', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ...finance, apiKeyLast4: '9876', status: 'not_connected' }));
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    const financeCard = screen.getByRole('heading', { name: 'WHIN-Finance' }).closest('section')!;
    fireEvent.click(within(financeCard).getByRole('button', { name: 'Edit' }));
    const key = await screen.findByLabelText('API key');
    expect(key).toHaveValue('');
    expect(screen.getByText('The saved key ends in WXYZ. Leave this empty to keep it.')).toBeInTheDocument();
    fireEvent.change(key, { target: { value: 'whk_test_new_9876' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ mode: 'mock', baseUrl: 'http://localhost:4000', apiKey: 'whk_test_new_9876' });
    await waitFor(() => expect(within(financeCard).getByText('•••• 9876')).toBeInTheDocument());
  });

  it('a new webhook secret is asked for first, then shown once', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { secret: 'whsec_shown_once_123' }));
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    const financeCard = screen.getByRole('heading', { name: 'WHIN-Finance' }).closest('section')!;
    fireEvent.click(within(financeCard).getByRole('button', { name: 'New webhook secret' }));
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'New webhook secret' }));
    expect(await screen.findByText('whsec_shown_once_123')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/integrations/finance/webhook-secret');
  });

  it('the failure reason is written in the page’s language from its code (not the API’s old sentence)', () => {
    const failed = { ...finance, status: 'failed' as const, statusReason: 'credential_rejected', statusMessage: 'The API key was refused. Check it, or make a new key in the other system.' };
    renderIn('ar', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[failed, crm]} canEdit />);
    expect(screen.getByText('تم رفض مفتاح API. تحقق منه أو أنشئ مفتاحًا جديدًا في النظام الآخر.')).toBeInTheDocument();
    expect(screen.queryByText(/The API key was refused/)).toBeNull();
  });

  it('shows the full webhook address with a copy button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    expect(screen.getByText(finance.webhookUrl!)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the webhook address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(finance.webhookUrl));
  });

  it('a saved key is not moved: changing the mode asks for the key again before saving', async () => {
    renderIn('en', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit />);
    const financeCard = screen.getByRole('heading', { name: 'WHIN-Finance' }).closest('section')!;
    fireEvent.click(within(financeCard).getByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Live' }));
    expect(screen.getAllByText('Enter the API key again: a saved key is never sent to a new address or mode.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a non-owner reads only (Arabic, right to left words)', () => {
    renderIn('ar', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[finance, crm]} canEdit={false} />);
    expect(screen.getByText('متصل')).toBeInTheDocument();
    expect(screen.getByText('غير متصل')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'اختبار' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'مزامنة الآن' })).toBeNull();
  });

  it('Hindi status words', () => {
    renderIn('hi', <IntegrationsSettings timeZone="Asia/Kolkata" connections={[{ ...finance, status: 'failed', statusMessage: 'x' }, crm]} canEdit />);
    expect(screen.getByText('विफल')).toBeInTheDocument();
    expect(screen.getByText('कनेक्ट नहीं')).toBeInTheDocument();
  });
});
