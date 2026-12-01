// @vitest-environment jsdom
// M01-02, M01-08, M01-05: the import wizard, the public preference centre and the rights requests.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { PreferencePage, RightsRequest } from '@/lib/privacy';
import { WhinUiProviders } from '../whin-ui-providers';
import { ImportWizard } from './import-wizard';
import { PreferenceForm, UnsubscribeButton } from './preference-form';
import { PrivacyRequestDetail, PrivacyRequests } from './privacy-requests';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/settings/privacy-requests' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const page: PreferencePage = {
  companyId: 'c1',
  companyName: 'Lotus Retail',
  brand: { id: 'b1', name: 'Lotus Home' },
  language: 'hi',
  greetingName: 'Aditya',
  maskedEmail: 'a***@example.in',
  purposes: [
    { purpose: 'email', status: 'given' },
    { purpose: 'whatsapp', status: null },
    { purpose: 'sms', status: 'withdrawn' },
    { purpose: 'calls', status: null },
    { purpose: 'profiling', status: 'objected' },
  ],
  noticeUrl: '/privacy/c1/hi',
};

describe('Preference centre (M01-08)', () => {
  it('shows the purposes in Hindi and saves the choices to the public API', async () => {
    const fetch = vi.fn(() => reply({ ...page, purposes: page.purposes.map((item) => ({ ...item, status: 'withdrawn' })) }));
    vi.stubGlobal('fetch', fetch);
    renderIn('hi', <PreferenceForm token="t.o.k" page={page} />);
    expect(screen.getByText(MESSAGES.hi['preferences.title'])).toBeTruthy();
    expect((screen.getByLabelText(MESSAGES.hi['contacts.purpose.email']) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByText(MESSAGES.hi['preferences.unsubscribeAll']));
    await waitFor(() => expect(screen.getByText(MESSAGES.hi['preferences.saved'])).toBeTruthy());
    expect(fetch).toHaveBeenCalledWith('/api/v1/public/preferences/t.o.k', expect.objectContaining({ method: 'POST', body: JSON.stringify({ unsubscribeAll: true, language: 'hi' }) }));
    expect((screen.getByLabelText(MESSAGES.hi['contacts.purpose.email']) as HTMLInputElement).checked).toBe(false);
  });

  it('asks to delete the data only after a confirm step, then says to check the email; unsubscribes with one button (Arabic)', async () => {
    const fetch = vi.fn(() => reply({ received: true, status: 'awaiting_confirmation' }, 201));
    vi.stubGlobal('fetch', fetch);
    renderIn('ar', <PreferenceForm token="t.o.k" page={{ ...page, language: 'ar' }} />);
    fireEvent.click(screen.getByText(MESSAGES.ar['preferences.requestErasure']));
    // Nothing is sent before the person confirms in the dialog.
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(MESSAGES.ar['preferences.askErasureTitle'])).toBeTruthy();
    fireEvent.click(screen.getByText(MESSAGES.ar['preferences.askSend']));
    await waitFor(() => expect(screen.getByText(MESSAGES.ar['preferences.awaitingConfirmation'].replace('{email}', 'a***@example.in'))).toBeTruthy());
    expect(fetch).toHaveBeenCalledWith('/api/v1/public/preferences/t.o.k/requests', expect.objectContaining({ body: JSON.stringify({ type: 'erasure' }) }));
    renderIn('ar', <UnsubscribeButton token="t.o.k" />);
    fireEvent.click(screen.getByText(MESSAGES.ar['preferences.unsubscribeEmail']));
    await waitFor(() => expect(screen.getByText(MESSAGES.ar['preferences.unsubscribed'])).toBeTruthy());
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/public/preferences/t.o.k', expect.objectContaining({ body: JSON.stringify({ purposes: { email: false } }) }));
  });
});

describe('Import wizard (M01-02)', () => {
  it('uploads a file, shows the mapping, refuses to go on without an identifier column', async () => {
    const fetch = vi.fn(() =>
      reply({ id: 'i1', fileName: 'list.csv', format: 'csv', status: 'draft', rowCount: 2, headings: ['City'], mapping: { City: 'city' }, counts: {}, createdBy: 'Priya', createdAt: '2026-12-01T10:00:00Z', completedAt: null, sampleRows: [['Pune']], suggested: { City: 'city' } }, 201),
    );
    vi.stubGlobal('fetch', fetch);
    const { container } = renderIn('en', <ImportWizard history={[]} brands={[{ id: 'b1', name: 'Lotus Home' }]} fields={[]} notices={[]} timeZone="Asia/Kolkata" />);
    expect(screen.getByText(MESSAGES.en['imports.history.emptyTitle'])).toBeTruthy();
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['City\nPune\n'], 'list.csv', { type: 'text/csv' })] } });
    await waitFor(() => expect(screen.getByText(MESSAGES.en['imports.map.needIdentifier'])).toBeTruthy());
    expect((screen.getByText(MESSAGES.en['imports.next']).closest('button') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Privacy requests (M01-05)', () => {
  const request: RightsRequest = {
    id: 'r1',
    number: 7,
    contact: { id: 'c1', displayName: 'Ananya Iyer', erased: false },
    type: 'access',
    receivedVia: 'email',
    details: null,
    status: 'in_progress',
    outcome: null,
    receivedAt: '2026-10-01T10:00:00Z',
    dueOn: '2026-10-31',
    due: 'overdue',
    completedAt: null,
    acknowledgedAt: null,
    inboxRequestId: 'x',
    recordedBy: 'Priya',
    confirmedAt: null,
    sample: false,
  };

  it('lists requests with their due date and an overdue chip, in Arabic', () => {
    renderIn('ar', <PrivacyRequests items={[request]} responseDays={30} contacts={[]} canTestKeywords={false} timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText(MESSAGES.ar['privacy.due.overdue']).length).toBeGreaterThan(0);
    expect(screen.getAllByText(MESSAGES.ar['privacy.type.access']).length).toBeGreaterThan(0);
    expect(screen.queryByText(MESSAGES.ar['privacy.test.title'])).toBeNull();
  });

  it('an unconfirmed preference-page erasure: no download or erase, the reason and the identity check instead', () => {
    const waiting: RightsRequest = { ...request, type: 'erasure', receivedVia: 'preference_page', status: 'awaiting_confirmation', dueOn: null, due: 'not_started', inboxRequestId: null };
    renderIn('en', <PrivacyRequestDetail detail={{ request: waiting, history: [{ event: 'confirmation_sent', note: null, actor: null, at: '2026-12-01T10:00:00Z' }] }} timeZone="Asia/Kolkata" />);
    expect(screen.getByText(MESSAGES.en['privacy.notConfirmed'])).toBeTruthy();
    expect(screen.getAllByText(MESSAGES.en['privacy.status.awaiting-confirmation']).length).toBeGreaterThan(0);
    expect(screen.getByText(MESSAGES.en['privacy.dueNotStarted'])).toBeTruthy();
    expect(screen.queryByText(MESSAGES.en['privacy.exportJson'])).toBeNull();
    expect(screen.queryByText(MESSAGES.en['privacy.erase'])).toBeNull();
    expect(screen.getByText(MESSAGES.en['privacy.verifyIdentity'])).toBeTruthy();
  });
});
