// @vitest-environment jsdom
// M21-05 Audience › Accounts: the list with score and suggestions (create from a domain), and one
// account: score reasons, committee with missing roles, role changes and adding a person.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Account, AccountDetail } from '@/lib/accounts';
import { WhinUiProviders } from '../whin-ui-providers';
import { AccountDetailView } from './account-detail';
import { AccountsList } from './accounts-list';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/audience/accounts' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const account: Account = {
  id: 'a1',
  name: 'Acme Retail',
  domain: 'acme.in',
  industry: 'Retail',
  sizeBand: '51_200',
  country: 'IN',
  owner: null,
  score: 42,
  reasons: [
    { code: 'lead_scores', points: 14, max: 35, value: 40 },
    { code: 'engagement', points: 8, max: 30, value: 5 },
    { code: 'committee', points: 10, max: 20, value: 2 },
    { code: 'engaged_people', points: 10, max: 15, value: 3 },
  ],
  scoredAt: '2026-12-10T08:00:00.000Z',
  memberCount: 3,
  status: 'active',
  createdAt: '2026-12-01T08:00:00.000Z',
  createdBy: 'Priya',
};
const detail: AccountDetail = {
  ...account,
  members: [
    { contactId: 'c1', displayName: 'Ravi K', email: 'ravi@acme.in', role: 'decision_maker', linkedVia: 'domain', addedAt: '2026-12-01T08:00:00.000Z', leadScore: 60, lastActivityAt: '2026-12-09T08:00:00.000Z' },
    { contactId: 'c2', displayName: 'Meena S', email: 'meena@acme.in', role: 'champion', linkedVia: 'hand', addedAt: '2026-12-01T08:00:00.000Z', leadScore: null, lastActivityAt: null },
  ],
  hiddenMembers: 1,
  committee: [
    { role: 'decision_maker', count: 1 },
    { role: 'champion', count: 1 },
    { role: 'influencer', count: 0 },
    { role: 'user', count: 0 },
    { role: 'blocker', count: 0 },
    { role: 'unknown', count: 0 },
  ],
  missingRoles: ['influencer', 'user'],
  activity: [{ contactId: 'c1', displayName: 'Ravi K', type: 'page_view', occurredAt: '2026-12-09T08:00:00.000Z', summary: { page: '/pricing' } }],
  canEdit: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Audience › Accounts (M21-05)', () => {
  it('lists accounts with their score and creates one from a suggested domain', async () => {
    const fetchMock = vi.fn(async () => answer(201, { ...detail, id: 'new1', name: 'Globex' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AccountsList items={[account]} industries={['Retail']} suggestions={[{ domain: 'globex.co.in', contacts: 4, examples: ['Asha', 'Imran'] }]} canEdit query={{ q: '', industry: '', size: '', minScore: '' }} />);
    expect(screen.getAllByText('Acme Retail').length).toBeGreaterThan(0);
    expect(screen.getAllByText('42 of 100').length).toBeGreaterThan(0);
    expect(screen.getByText('4 people · Asha, Imran')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect((screen.getByLabelText(/Company name/) as HTMLInputElement).value).toBe('Globex');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add account' }).at(-1)!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/accounts'), expect.objectContaining({ method: 'POST', body: expect.stringContaining('"domain":"globex.co.in"') })));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/audience/accounts/new1'));
  });

  it('one account: reasons, committee with missing roles, role change, hidden people (Hindi)', async () => {
    const fetchMock = vi.fn(async () => answer(200, { ...detail, members: [{ ...detail.members[0]!, role: 'influencer' }, detail.members[1]!] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('hi', <AccountDetailView account={detail} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('छूटी भूमिकाएँ: प्रभावक, उपयोगकर्ता')).toBeTruthy();
    expect(screen.getByText('सदस्यों के लीड स्कोर (औसत 40)')).toBeTruthy();
    expect(screen.getByText('35 में से 14')).toBeTruthy();
    expect(screen.getByText('दूसरे ब्रांडों के 1 और लोग नहीं दिखाए गए।')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Ravi K की भूमिका'), { target: { value: 'influencer' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/accounts/a1/members/c1'), expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ role: 'influencer' }) })));
  });
});
