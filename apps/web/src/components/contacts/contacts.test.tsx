// @vitest-environment jsdom
// M01-01, M01-03, M01-04: the contact list, profile and consent actions, notices, in EN/AR/HI.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Contact, ContactQuery, NoticesOverview } from '@/lib/contacts';
import { PrivacyNotices } from '../settings/privacy-notices';
import { WhinUiProviders } from '../whin-ui-providers';
import { ContactProfile } from './contact-profile';
import { ContactsList } from './contacts-list';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/audience' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const contact: Contact = {
  id: 'c0c00000-0000-4000-8000-200000000001',
  firstName: 'Ananya',
  lastName: 'Iyer',
  displayName: 'Ananya Iyer',
  email: 'ananya.iyer@example.in',
  phone: '+919820007919',
  whatsapp: '+919820007919',
  language: 'en',
  city: 'Chennai',
  country: 'IN',
  companyName: 'Iyer Interiors',
  source: 'website',
  ownerId: null,
  owner: null,
  tags: ['vip'],
  brandIds: ['b1'],
  custom: {},
  status: 'active',
  mergedInto: null,
  consents: { email: 'given', whatsapp: null, sms: 'withdrawn', calls: null, profiling: null },
  crm: { status: 'not_linked', id: null, syncedAt: null },
  sample: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
};
const query: ContactQuery = { q: '', tag: '', brand: '', source: '', consentPurpose: 'email', consentState: '', sort: 'name', segment: '' };
const context = { brands: [{ id: 'b1', name: 'Lotus Home' }], owners: [], fields: [] };

describe('Contacts (M01-01, M01-03)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    push.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Contacts', 'Email: Given', 'SMS: Withdrawn'],
    ['ar', 'جهات الاتصال', 'البريد الإلكتروني – ممنوحة', 'الرسائل النصية – مسحوبة'],
    ['hi', 'संपर्क', 'ईमेल – दी गई', 'एसएमएस – वापस ली गई'],
  ] as const)('lists contacts with consent chips per purpose in %s', (locale, title, given, withdrawn) => {
    renderIn(
      locale,
      <ContactsList query={query} page={{ items: [contact], total: 1, nextCursor: null }} tags={['vip']} context={context} companyCountry="IN" timeZone="Asia/Kolkata" canEdit />,
    );
    expect(screen.getByRole('heading', { level: 1, name: new RegExp(title) })).toBeTruthy();
    expect(screen.getAllByText('Ananya Iyer').length).toBeGreaterThan(0);
    expect(screen.getAllByText(given).length).toBeGreaterThan(0);
    expect(screen.getAllByText(withdrawn).length).toBeGreaterThan(0);
  });

  it('the Add sheet warns about a duplicate as soon as the email is entered', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { matches: [{ id: contact.id, displayName: 'Ananya Iyer', field: 'email', visible: true }] }));
    renderIn('en', <ContactsList query={query} page={{ items: [contact], total: 1, nextCursor: null }} tags={[]} context={context} companyCountry="IN" timeZone="UTC" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: /Add contact/ }));
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'Ananya.Iyer@example.in' } });
    fireEvent.blur(email);
    await waitFor(() => expect(screen.getByText(/Ananya Iyer already has this email/)).toBeTruthy());
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/api/v1/contacts/check?email=Ananya.Iyer%40example.in');
  });

  it('MF-3: an erased person’s email shows the warning; a privacy manager may tick and save anyway', async () => {
    fetchMock.mockResolvedValue(answer(200, { matches: [] }));
    fetchMock.mockResolvedValueOnce(answer(200, { matches: [] }));
    fetchMock.mockResolvedValueOnce(answer(409, { error: { code: 'contact_previously_erased', message: 'erased', fields: [], details: { canConfirm: true } } }));
    renderIn('en', <ContactsList query={query} page={{ items: [contact], total: 1, nextCursor: null }} tags={[]} context={context} companyCountry="IN" timeZone="UTC" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: /Add contact/ }));
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'gone@example.in' } });
    fireEvent.blur(email);
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.en['contacts.save'] }));
    await waitFor(() => expect(screen.getByText(MESSAGES.en['contacts.erasedWarning'])).toBeTruthy());
    fireEvent.click(screen.getByLabelText(MESSAGES.en['contacts.erasedConfirm']));
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.en['contacts.save'] }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => String((call[1] as RequestInit | undefined)?.body ?? '').includes('"confirmErased":true'))).toBe(true));
  });

  it('hides Add contact without contacts:edit', () => {
    renderIn('en', <ContactsList query={query} page={{ items: [contact], total: 1, nextCursor: null }} tags={[]} context={context} companyCountry="IN" timeZone="UTC" canEdit={false} />);
    expect(screen.queryByRole('button', { name: /Add contact/ })).toBeNull();
  });

  function profile(locale: Locale = 'en', canEdit = true) {
    return renderIn(
      locale,
      <ContactProfile
        contact={contact}
        consent={{ current: contact.consents, items: [] }}
        events={{ items: [{ id: 'e1', type: 'purchase', occurredAt: '2026-11-25T10:00:00.000Z', channel: null, summary: { order: 'LR-1' }, source: 'store', amount: { amount: '2499.50', currency: 'INR' } }], nextCursor: null }}
        context={context}
        companyCountry="IN"
        format={{ timeZone: 'Asia/Kolkata', grouping: 'lakh' }}
        canEdit={canEdit}
        crmLinked={false}
      />,
    );
  }

  it('withdraws consent with one action per purpose, and shows it at once', async () => {
    profile();
    fireEvent.click(screen.getByRole('tab', { name: 'Consent' }));
    const panel = screen.getByRole('tabpanel', { name: 'Consent' });
    const emailRow = within(panel).getByText('Email').closest('li')!;
    fireEvent.click(within(emailRow).getByRole('button', { name: 'Withdraw' }));
    expect(screen.getByRole('dialog', { name: 'Withdraw consent for Email' })).toBeTruthy();
    const withdrawn = { current: { ...contact.consents, email: 'withdrawn' }, items: [{ id: 'r1', purpose: 'email', status: 'withdrawn', source: 'manual', occurredAt: '2026-12-01T10:00:00.000Z', recordedAt: '2026-12-01T10:00:00.000Z', notice: null, language: 'en', ip: null, userAgent: null, proof: 'Asked on the phone', recordedBy: 'Priya Sharma', copiedFrom: null }] };
    fetchMock.mockResolvedValueOnce(answer(201, withdrawn)).mockResolvedValueOnce(answer(200, { items: [], nextCursor: null }));
    fireEvent.change(screen.getByLabelText(/Proof or note/), { target: { value: 'Asked on the phone' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(screen.getAllByText('Email: Withdrawn').length).toBeGreaterThan(0));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/v1/contacts/${contact.id}/consent`);
    expect(JSON.parse(init.body)).toEqual({ purpose: 'email', status: 'withdrawn', source: 'manual', proof: 'Asked on the phone' });
    expect(within(panel).getByText('Asked on the phone')).toBeTruthy();
    // The withdrawn purpose now offers "Record consent" again.
    expect(within(within(panel).getAllByText('Email')[0]!.closest('li')!).getByRole('button', { name: 'Record consent' })).toBeTruthy();
  });

  it('shows the timeline with purchase amounts in the company format, and the CRM tab when not linked', () => {
    profile();
    fireEvent.click(screen.getByRole('tab', { name: 'Timeline' }));
    expect(screen.getByText('Purchase')).toBeTruthy();
    expect(screen.getByText(/2,499\.50/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'CRM' }));
    expect(screen.getByText('No CRM connected')).toBeTruthy();
  });

  it.each([
    ['ar', 'الموافقة', 'سحب'],
    ['hi', 'सहमति', 'वापस लें'],
  ] as const)('the profile works in %s', (locale, consentTab, withdraw) => {
    profile(locale);
    fireEvent.click(screen.getByRole('tab', { name: consentTab }));
    expect(screen.getAllByRole('button', { name: withdraw }).length).toBe(1);
  });

  it('offers no consent actions without contacts:edit', () => {
    profile('en', false);
    fireEvent.click(screen.getByRole('tab', { name: 'Consent' }));
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });
});

describe('Settings → Privacy notices (M01-04)', () => {
  const overview: NoticesOverview = {
    items: [
      { id: 'n2', language: 'en', version: 2, title: 'Lotus Retail privacy notice', body: 'Intro\n\n- One\n- Two', effectiveFrom: '2026-11-01', status: 'published', publishedAt: '2026-10-29T00:00:00Z', current: true, createdAt: '', updatedAt: '' },
      { id: 'n1', language: 'en', version: 1, title: 'Lotus Retail privacy notice', body: 'Old', effectiveFrom: '2026-01-01', status: 'published', publishedAt: '2026-01-01T00:00:00Z', current: false, createdAt: '', updatedAt: '' },
    ],
    requiredLanguages: ['en', 'hi'],
    missingLanguages: ['hi'],
    publicUrls: { en: 'http://localhost:3220/privacy/x/en', ar: 'http://localhost:3220/privacy/x/ar', hi: 'http://localhost:3220/privacy/x/hi' },
  };

  it('warns about a missing required language, shows current and older versions, the public link and older consents', () => {
    renderIn(
      'en',
      <PrivacyNotices
        overview={overview}
        older={[{ contactId: 'c1', displayName: 'Vihaan Patel', purpose: 'email', language: 'en', consentedVersion: 1, currentVersion: 2, occurredAt: '2026-10-10T00:00:00Z' }]}
        canEdit
        timeZone="Asia/Kolkata"
      />,
    );
    expect(screen.getByText(/No current notice in/)).toBeTruthy();
    expect(screen.getAllByText('Current').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Older version').length).toBeGreaterThan(0);
    expect(screen.getByText('http://localhost:3220/privacy/x/en')).toBeTruthy();
    expect(screen.getAllByText('Vihaan Patel').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /New version/ })).toBeTruthy();
  });

  it('is read-only without notices:manage, in Arabic', () => {
    renderIn('ar', <PrivacyNotices overview={overview} older={[]} canEdit={false} timeZone="Asia/Dubai" />);
    expect(screen.getByText('يمكن للمالكين ومديري التسويق فقط كتابة الإشعارات ونشرها.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /إصدار جديد/ })).toBeNull();
  });
});
