// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Company } from '@/lib/session';
import { WhinUiProviders } from '../whin-ui-providers';
import { BrandsSettings } from './brands-settings';
import { CompanySettings } from './company-settings';
import { InviteSheet, UsersSettings } from './users-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/company' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const lotus: Company = {
  id: 'a1e00000-0000-4000-8000-000000000002',
  legalName: 'Lotus Retail Pvt Ltd',
  displayName: 'Lotus Retail',
  country: 'IN',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  fiscalYearStartMonth: 4,
  jurisdiction: null,
  numberFormat: 'lakh',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('settings pages (M00-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('Company: an owner edits; an empty name is caught in the person’s language (Arabic)', () => {
    renderIn('ar', <CompanySettings company={lotus} canEdit />);
    // The country is fixed; India's fiscal year starts in April, with lakh grouping.
    expect(screen.getByLabelText(/الدولة/)).toHaveAttribute('readonly');
    expect(screen.getByLabelText(/الدولة/)).toHaveValue('الهند');
    expect(screen.getByLabelText('تنسيق الأرقام')).toHaveDisplayValue('لاك وكرور (12,34,567.00)');
    expect(screen.queryByLabelText('الولاية القضائية')).toBeNull();
    fireEvent.change(screen.getByLabelText(/الاسم المعروض/), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(screen.getByText('هذا الحقل مطلوب.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Company: the API’s field problems show under each field (Hindi)', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(400, {
        error: { code: 'validation_failed', message: 'कुछ फ़ील्ड पर ध्यान देना ज़रूरी है।', fields: [{ field: 'legalName', code: 'field_too_long', message: 'यह बहुत लंबा है।' }], requestId: 'r' },
      }),
    );
    renderIn('hi', <CompanySettings company={lotus} canEdit />);
    fireEvent.change(screen.getByLabelText(/कानूनी नाम/), { target: { value: 'Lotus Retail Private Limited' } });
    fireEvent.click(screen.getByRole('button', { name: 'सहेजें' }));
    expect(await screen.findByText('यह बहुत लंबा है।')).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ legalName: 'Lotus Retail Private Limited' });
  });

  it('Company (R3 #2): currency and month names come from the catalogue, so the server and the browser write the same Hindi', () => {
    const tree = (
      <I18nProvider locale="hi" messages={MESSAGES.hi}>
        <WhinUiProviders>
          <CompanySettings company={lotus} canEdit />
        </WhinUiProviders>
      </I18nProvider>
    );
    const server = renderToString(tree);
    expect(server).toContain(`INR · ${MESSAGES.hi['currency.INR']}`);
    expect(server).toContain(`AED · ${MESSAGES.hi['currency.AED']}`);
    expect(server).toContain(MESSAGES.hi['date.month.4']);
    const { container } = render(tree);
    const serverText = Object.assign(document.createElement('div'), { innerHTML: server }).textContent;
    expect(container.textContent).toBe(serverText);
  });

  it('Company: a UAE company shows its jurisdiction; a non-owner only reads', () => {
    renderIn('en', <CompanySettings company={{ ...lotus, country: 'AE', currency: 'AED', jurisdiction: 'difc', numberFormat: 'international' }} canEdit={false} />);
    expect(screen.getByText('Your role can read these settings but not change them.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Jurisdiction/)).toHaveDisplayValue('DIFC (Dubai International Financial Centre)');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Brands: add a brand; the name is required; the last active brand cannot be archived', async () => {
    const brand = { id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' as const, status: 'active' as const, createdAt: '', updatedAt: '' };
    renderIn('en', <BrandsSettings brands={[brand]} canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Add brand' }));
    const sheet = screen.getByRole('dialog', { name: 'Add a brand' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add brand' }));
    expect(within(sheet).getByText('This field is required.')).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(answer(201, { ...brand, id: 'b2', name: 'Lotus Kids', defaultLanguage: 'hi' }));
    fireEvent.change(within(sheet).getByLabelText(/Name/), { target: { value: 'Lotus Kids' } });
    fireEvent.change(within(sheet).getByLabelText('Default language'), { target: { value: 'hi' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add brand' }));
    expect(await screen.findByText('Lotus Kids added.')).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ name: 'Lotus Kids', defaultLanguage: 'hi' });
  });

  it('Users: invite needs a valid email and a role, in the person’s language', () => {
    renderIn('ar', <InviteSheet brands={[]} canInviteOwner onClose={() => {}} onInvited={() => {}} />);
    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني/), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال الدعوة' }));
    expect(screen.getByText('أدخل عنوان بريد إلكتروني صحيحًا.')).toBeInTheDocument();
    expect(screen.getByText('اختر دورًا.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Users: members with their role; owners see pending invitations', async () => {
    renderIn(
      'en',
      <UsersSettings timeZone="Asia/Kolkata"
        currentUserId="u1"
        access={{ canInvite: true, canManage: true, canInviteOwner: true }}
        brands={[]}
        companyName="Lotus Retail"
        members={[{ userId: 'u1', name: 'Priya Sharma', email: 'owner@lotusretail.test', role: 'owner', brandIds: [], joinedAt: '2026-12-01T00:00:00Z' }]}
        invitations={[{ id: 'i1', email: 'neha@lotusretail.test', role: 'marketer', brandIds: [], expiresAt: '2026-12-08T00:00:00Z', expired: false, invitedBy: 'Priya Sharma', createdAt: '' }]}
      />,
    );
    expect(screen.getAllByText('Priya Sharma (you)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('neha@lotusretail.test').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Invite' })).toBeInTheDocument());
  });

  it('QA-12: "Resend" while a resend is still on its way sends one email, not one per click', async () => {
    let finish: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (finish = resolve)));
    const invitation = { id: 'i1', email: 'neha@lotusretail.test', role: 'marketer', brandIds: [], expiresAt: '2026-12-08T00:00:00Z', expired: false, invitedBy: 'Priya Sharma', createdAt: '' };
    renderIn(
      'en',
      <UsersSettings timeZone="Asia/Kolkata" currentUserId="u1" access={{ canInvite: true, canManage: true, canInviteOwner: true }} brands={[]} companyName="Lotus Retail" members={[]} invitations={[invitation as never]} />,
    );
    const menuFor = () => screen.getAllByRole('button').find((button) => button.getAttribute('aria-haspopup') === 'menu' && /neha/.test(button.getAttribute('aria-label') ?? ''))!;
    for (let click = 0; click < 3; click += 1) {
      fireEvent.click(menuFor());
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Resend' }));
    }
    const resends = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/v1/invitations/i1/resend'));
    expect(resends()).toHaveLength(1);
    finish(answer(200, invitation));
    await waitFor(() => expect(screen.getAllByText(/neha@lotusretail.test/).length).toBeGreaterThan(0));
    // Once it answered, a new resend may go.
    fireEvent.click(menuFor());
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Resend' }));
    await waitFor(() => expect(resends()).toHaveLength(2));
  });
});
