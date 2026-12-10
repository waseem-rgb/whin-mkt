// @vitest-environment jsdom
// M00-05: what each role sees — the Menu, Home tiles, tab bar, settings pages and the
// no-permission state — plus Settings → Users (roles, brands) and Settings → Roles & limits.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { APPS, appsFor, favouritesFrom, tabBarApps } from '@/lib/apps';
import { MATRIX_ROLES, matrixRoleKey, type Permission, permissionAreaKey, permissionLabelKey, PERMISSIONS } from '@/lib/permissions';
import type { SessionInfo } from '@/lib/session';
import { AppShell } from './app-shell';
import { HomeTopApps } from './home-top-apps';
import { type RolesAnswer, RolesSettings } from './settings/roles-settings';
import { SettingsNav } from './settings/settings-nav';
import { MemberSheet, UsersSettings } from './settings/users-settings';
import { WhinUiProviders } from './whin-ui-providers';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

/** The roles' permissions, as the API sends them (docs/permissions.md). */
const VIEWER: Permission[] = ['users:view', 'country-packs:view', 'plan:view', 'budget:view', 'campaigns:view', 'content:view', 'journeys:view', 'analytics:view'];
const AGENCY: Permission[] = ['country-packs:view', 'country-packs:check', 'contacts:view', 'contacts:edit', 'campaigns:view', 'campaigns:edit', 'content:view', 'content:edit', 'sends:send', 'journeys:view', 'journeys:edit', 'analytics:view', 'agents:use'];

function sessionAs(role: SessionInfo['role'], permissions: Permission[], favourites: string[] | null = null): SessionInfo {
  return {
    user: { id: 'u1', name: 'Rohan Gupta', email: 'viewer@lotusretail.test', language: 'en', theme: 'light', favourites },
    role,
    permissions,
    brandIds: role === 'agency' ? ['b1'] : null,
    company: {
      id: 'c1',
      legalName: 'Lotus Retail Pvt Ltd',
      displayName: 'Lotus Retail',
      country: 'IN',
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      jurisdiction: null,
      numberFormat: 'lakh',
      updatedAt: '',
    },
    companies: [{ id: 'c1', displayName: 'Lotus Retail', role: role ?? 'viewer' }],
  };
}

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const shell = (session: SessionInfo, children: ReactNode = <HomeTopApps />, locale: Locale = 'en') =>
  renderIn(
    locale,
    <AppShell theme="light" session={session}>
      {children}
    </AppShell>,
  );

const openMenu = () => {
  fireEvent.click(within(document.querySelector('header.app-header') as HTMLElement).getByRole('button', { name: /Menu|القائمة/ }));
  return screen.getByRole('dialog');
};

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('permissions in the web app (M00-05)', () => {
  it('the web’s permission list is the API’s (docs/permissions.md), each with a name in every language', () => {
    const doc = readFileSync(resolve(process.cwd(), '../../docs/permissions.md'), 'utf8');
    const documented = [...doc.matchAll(/^\| `([a-z-]+:[a-z-]+)` \|/gm)].map((match) => match[1]);
    expect(documented).toEqual([...PERMISSIONS]);
    for (const locale of ['en', 'ar', 'hi'] as const) {
      for (const permission of PERMISSIONS) {
        expect(MESSAGES[locale][permissionLabelKey(permission)], `${locale} ${permission}`).toBeTruthy();
        expect(MESSAGES[locale][permissionAreaKey(permission)], `${locale} ${permission} area`).toBeTruthy();
      }
      for (const role of MATRIX_ROLES) expect(MESSAGES[locale][matrixRoleKey(role)]).toBeTruthy();
    }
  });

  it('every app that needs a permission names a known one', () => {
    for (const app of APPS) if (app.permission) expect(PERMISSIONS).toContain(app.permission);
    // Home, Inbox and Settings are for everyone.
    expect(APPS.filter((app) => !app.permission).map((app) => app.id)).toEqual(['home', 'inbox', 'settings']);
  });
});

describe('the Menu, Home tiles and tab bar hide what the role cannot open', () => {
  beforeEach(() => {
    pathname = '/';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('per role: Viewer has no contacts apps; Agency no plan or budget; nobody without permissions sees more than Home, Inbox, Settings', () => {
    const ids = (permissions: Permission[]) => appsFor({ permissions }).map((app) => app.id);
    expect(ids([...PERMISSIONS])).toEqual(APPS.map((app) => app.id));
    expect(ids(VIEWER)).not.toContain('audience');
    expect(ids(VIEWER)).not.toContain('agents');
    expect(ids(VIEWER)).toContain('analytics');
    expect(ids(AGENCY)).not.toContain('plan');
    expect(ids(AGENCY)).not.toContain('budget');
    expect(ids(AGENCY)).toContain('audience');
    expect(ids([])).toEqual(['home', 'inbox', 'settings']);
  });

  it('the Menu drawer lists only the Viewer’s apps (search too)', () => {
    shell(sessionAs('viewer', VIEWER));
    const drawer = openMenu();
    // The Audience app (contacts) is not found; Website, in the same group, is.
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'audience' } });
    expect(within(drawer).queryByText('Audience')).toBeNull();
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'website' } });
    expect(within(drawer).getAllByText('Website & UTM').length).toBeGreaterThan(0);
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'analytics' } });
    expect(within(drawer).getAllByText('Analytics & ROI').length).toBeGreaterThan(0);
  });

  it('the Menu drops whole groups the role has nothing in (Arabic)', () => {
    shell(sessionAs('viewer', []), <HomeTopApps />, 'ar');
    const drawer = openMenu();
    expect(within(drawer).queryByText(MESSAGES.ar['appGroup.channels'])).toBeNull();
    expect(within(drawer).getAllByText(MESSAGES.ar['appGroup.administration']).length).toBeGreaterThan(0);
  });

  it('Home tiles and the tab bar leave out Favourites the role cannot open', () => {
    shell(sessionAs('agency', AGENCY, ['budget', 'campaigns', 'settings']));
    const tiles = screen.getByText('Top apps').closest('section') ?? document.body;
    expect(within(tiles as HTMLElement).queryByText('Budget')).toBeNull();
    expect(within(tiles as HTMLElement).getAllByText('Campaigns').length).toBeGreaterThan(0);
    expect(tabBarApps(favouritesFrom(['settings', 'budget'], { permissions: [] })).map((app) => app.id)).toEqual(['settings']);
    expect(favouritesFrom(['budget', 'settings'], { permissions: VIEWER }).map((app) => app.id)).toEqual(['budget', 'settings']);
    expect(favouritesFrom(['budget', 'settings'], { permissions: AGENCY }).map((app) => app.id)).toEqual(['settings']);
  });

  it('a page reached by its address shows the no-permission state instead', () => {
    pathname = '/audience/segments';
    shell(sessionAs('viewer', VIEWER), <p>Secret contacts</p>);
    expect(screen.queryByText('Secret contacts')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: "You don't have access to this page" })).toBeInTheDocument();
    expect(screen.getByText(/Your role \(Viewer\) at Lotus Retail does not include it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to Home/ })).toHaveAttribute('href', '/');
  });

  it('pages the role may open show as usual', () => {
    pathname = '/settings/company';
    shell(sessionAs('viewer', VIEWER), <p>Company page</p>);
    expect(screen.getByText('Company page')).toBeInTheDocument();
  });
});

describe('settings pages per role', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    pathname = '/settings/users';
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the settings tabs: Agency sees Company, Brands and Country packs; a Viewer also Users and Roles & limits; everyone AI & agents (read only); Brand voice and Website tracking with content:view (M02-06, M11-01)', () => {
    const { unmount } = renderIn('en', <SettingsNav permissions={AGENCY} />);
    const nav = () => screen.getByRole('navigation', { name: 'Settings pages' });
    expect(within(nav()).getAllByRole('link').map((link) => link.textContent)).toEqual(['Company', 'Brands', 'Data region', 'Country packs', 'Contact fields', 'Privacy notices', 'AI & agents', 'Brand voice', 'Lead scoring', 'Lead pipeline', 'Ad lead forms', 'Lead sites', 'Website tracking']);
    unmount();
    renderIn('hi', <SettingsNav permissions={VIEWER} />);
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['कंपनी', 'ब्रांड', 'डेटा क्षेत्र', 'उपयोगकर्ता', 'भूमिकाएँ और सीमाएँ', 'देश पैक', 'AI और एजेंट', 'ब्रांड वॉइस', 'लीड स्कोरिंग', 'लीड पाइपलाइन', 'विज्ञापन लीड फ़ॉर्म', 'लीड साइटें', 'वेबसाइट ट्रैकिंग']);
  });

  const members = [
    { userId: 'u1', name: 'Priya Sharma', email: 'owner@lotusretail.test', role: 'owner' as const, brandIds: [], joinedAt: '2026-12-01T00:00:00Z' },
    { userId: 'u2', name: 'Sam Agency', email: 'agency@example.test', role: 'agency' as const, brandIds: ['b1'], joinedAt: '2026-12-01T00:00:00Z' },
  ];
  const brands = [
    { id: 'b1', name: 'Lotus Home' },
    { id: 'b2', name: 'Lotus Kids' },
  ];

  it('Users: an owner changes others (never their own row); Agency shows its brands', async () => {
    renderIn(
      'en',
      <UsersSettings timeZone="Asia/Kolkata" members={members} invitations={[]} access={{ canInvite: true, canManage: true, canInviteOwner: true }} brands={brands} companyName="Lotus Retail" currentUserId="u1" />,
    );
    expect(screen.getAllByText('Lotus Home').length).toBeGreaterThan(0);
    expect(screen.getAllByText('All brands').length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: 'Actions for Priya Sharma' })).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Sam Agency' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from company' }));
    expect(await screen.findByText('Remove Sam Agency?')).toBeInTheDocument();
    expect(screen.getByText('They lose access to Lotus Retail at once. Their past work stays.')).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove from company' }));
    expect(await screen.findByText('Sam Agency removed.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/members/u2');
    expect(fetchMock.mock.calls[0]![1].method).toBe('DELETE');
  });

  it('Users: someone who may only read sees no actions and no invitations', () => {
    renderIn('en', <UsersSettings timeZone="Asia/Kolkata" members={members} invitations={null} access={{ canInvite: false, canManage: false, canInviteOwner: false }} brands={brands} companyName="Lotus Retail" currentUserId="u9" />);
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(screen.queryByText('Invitations')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /Actions for/ })).toHaveLength(0);
  });

  it('Change role: Agency needs at least one brand; the API gets the role and brands (Arabic)', async () => {
    const onSaved = vi.fn();
    renderIn('ar', <MemberSheet member={{ ...members[1]!, role: 'viewer', brandIds: [] }} brands={brands} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/الدور/), { target: { value: 'agency' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(screen.getByText('اختر علامة تجارية واحدة على الأقل.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Lotus Kids'));
    fetchMock.mockResolvedValueOnce(answer(200, { ...members[1], brandIds: ['b2'] }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ role: 'agency', brandIds: ['b2'] });
  });

  it('Invite: a marketing manager is not offered the Owner role', () => {
    renderIn('en', <UsersSettings timeZone="Asia/Kolkata" members={members} invitations={[]} access={{ canInvite: true, canManage: false, canInviteOwner: false }} brands={brands} companyName="Lotus Retail" currentUserId="u9" />);
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    const options = within(screen.getByLabelText(/Role/)).getAllByRole('option').map((option) => option.textContent);
    expect(options).not.toContain('Owner');
    expect(options).toContain('Agency');
    expect(screen.getByText(/Only an owner can invite another owner/)).toBeInTheDocument();
  });
});

describe('Settings → Roles & limits', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const limits = (role: (typeof MATRIX_ROLES)[number], maxAudience: number | null, maxSpend: string | null) => ({
    role,
    maxAudience,
    maxSpend,
    currency: 'INR',
    editable: role !== 'owner',
    isDefault: true,
  });
  const roles: RolesAnswer = {
    permissions: [...PERMISSIONS],
    items: [
      { key: 'owner', permissions: [...PERMISSIONS], limits: limits('owner', null, null), brandScoped: false },
      { key: 'marketing_manager', permissions: [...PERMISSIONS].filter((p) => p !== 'users:manage'), limits: limits('marketing_manager', 50000, '100000'), brandScoped: false },
      { key: 'marketer', permissions: ['campaigns:view'], limits: limits('marketer', 5000, '10000'), brandScoped: false },
      { key: 'viewer', permissions: VIEWER, limits: limits('viewer', 0, '0'), brandScoped: false },
      { key: 'agency', permissions: AGENCY, limits: limits('agency', 0, '0'), brandScoped: true },
      { key: 'ai_agent', permissions: ['plan:edit'], limits: limits('ai_agent', 0, '0'), brandScoped: false },
    ],
  };

  it('shows each role’s limits in lakh grouping with the currency, and the matrix with names (no codes)', () => {
    renderIn('en', <RolesSettings roles={roles} canEdit numberFormat="lakh" />);
    expect(screen.getAllByText('50,000').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1,00,000.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No limit').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Export contacts').length).toBeGreaterThan(0);
    expect(screen.queryByText('contacts:export')).toBeNull();
    expect(screen.getAllByText('AI agent').length).toBeGreaterThan(0);
  });

  it('an owner edits a role’s limits; amounts are checked before sending; "No limit" sends empty', async () => {
    renderIn('en', <RolesSettings roles={roles} canEdit numberFormat="lakh" />);
    // The Owner row is fixed: no actions.
    expect(screen.queryAllByRole('button', { name: 'Actions for Owner' })).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Marketer' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit limits' }));
    const sheet = screen.getByRole('dialog', { name: 'Approval limits for Marketer' });
    fireEvent.change(within(sheet).getByLabelText('Max audience per send'), { target: { value: '5k' } });
    fireEvent.change(within(sheet).getByLabelText('Max spend per item (INR)'), { target: { value: '12.345' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect(within(sheet).getByText('Enter a whole number, 0 or more.')).toBeInTheDocument();
    expect(within(sheet).getByText('Enter an amount, e.g. 10000 or 2500.50.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(within(sheet).getByLabelText('Max audience per send'), { target: { value: '8000' } });
    fireEvent.click(within(sheet).getByLabelText('No spend limit'));
    fetchMock.mockResolvedValueOnce(answer(200, roles));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Limits for Marketer saved.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/roles/marketer/limits');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ maxAudience: 8000, maxSpend: null });
  });

  it('others only read (Hindi)', () => {
    renderIn('hi', <RolesSettings roles={roles} canEdit={false} numberFormat="lakh" />);
    expect(screen.getByText('मंज़ूरी सीमाएँ केवल मालिक बदल सकता है।')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /Actions for|के लिए/ })).toHaveLength(0);
  });
});
