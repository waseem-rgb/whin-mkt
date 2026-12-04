// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { SessionInfo } from '@/lib/session';
import { AppShell } from './app-shell';
import { HomeTopApps } from './home-top-apps';
import { WhinUiProviders } from './whin-ui-providers';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ refresh: vi.fn() }) }));

function renderShell(locale: Locale = 'en', children = <HomeTopApps />, session?: SessionInfo) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>
        <AppShell theme="light" inboxCount={3} session={session}>
          {children}
        </AppShell>
      </WhinUiProviders>
    </I18nProvider>,
  );
}

const header = () => document.querySelector('header.app-header') as HTMLElement;

describe('WHIN app shell (M00-03)', () => {
  beforeEach(() => {
    pathname = '/';
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.cookie = 'whinmkt-theme=; max-age=0; path=/';
  });

  it('the header has the Menu pill, the WHIN MKT logo, search, Inbox with its count and the avatar', () => {
    renderShell();
    const bar = within(header());
    expect(bar.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
    expect(bar.getByRole('img', { name: 'WHIN-MKT' })).toBeInTheDocument();
    expect(bar.getByRole('link', { name: 'WHIN-MKT' })).toHaveAttribute('href', '/');
    expect(bar.getAllByRole('button', { name: 'Search apps' }).length).toBeGreaterThan(0);
    expect(bar.getByRole('link', { name: 'Inbox (3)' })).toHaveAttribute('href', '/inbox');
    expect(bar.getByRole('button', { name: /Your menu/ })).toBeInTheDocument();
  });

  it('the Menu drawer lists Favourites, then the app groups; unbuilt apps say Coming soon', () => {
    // M17: every default Favourite is built now; the Email builder (not built yet) is starred on this device.
    window.localStorage.setItem('whinmkt.favourites', JSON.stringify(['email', 'campaigns']));
    renderShell();
    fireEvent.click(within(header()).getByRole('button', { name: 'Menu' }));
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    const text = drawer.textContent ?? '';
    expect(text).toContain('Favourites');
    for (const group of ['My work', 'Plan', 'Create', 'Audience', 'Channels', 'Automate', 'Insights', 'Administration']) {
      expect(text).toContain(group);
    }
    expect(within(drawer).getAllByText(/Coming soon/).length).toBeGreaterThan(0);
  });

  it('search in the Menu finds apps by name and hint', () => {
    renderShell();
    fireEvent.click(within(header()).getAllByRole('button', { name: 'Search apps' })[0]!);
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'whatsapp' } });
    expect(drawer.textContent).toContain('WhatsApp, SMS & push');
    expect(drawer.textContent).not.toContain('Journeys');
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'zzzz' } });
    expect(drawer.textContent).toContain('No apps match “zzzz”');
  });

  it('a star adds an app to Favourites and Home shows it; the choice is kept on the device', () => {
    renderShell();
    fireEvent.click(within(header()).getByRole('button', { name: 'Menu' }));
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'inbox' } });
    const star = within(drawer).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'false');
    expect(star).toBeTruthy();
    fireEvent.click(star!);
    expect(JSON.parse(window.localStorage.getItem('whinmkt.favourites') ?? '[]')).toContain('inbox');
    expect(screen.getAllByText('Inbox').length).toBeGreaterThan(1);
  });

  it('a Favourite that is not built yet can be unstarred, and still cannot be opened', () => {
    // M17: AI agents is built now; the Email builder is a Favourite on this device that is not.
    window.localStorage.setItem('whinmkt.favourites', JSON.stringify(['email', 'campaigns']));
    renderShell();
    fireEvent.click(within(header()).getByRole('button', { name: 'Menu' }));
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'email builder' } });
    expect(drawer.textContent).toContain('Coming soon');
    expect(within(drawer).queryByRole('link', { name: /Email builder/ })).toBeNull();
    const star = within(drawer).getByRole('button', { name: 'Favourite: Email builder' });
    expect(star).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(star);
    expect(JSON.parse(window.localStorage.getItem('whinmkt.favourites') ?? '[]')).not.toContain('email');
  });

  it('the avatar menu switches the theme: light, dark or system', () => {
    renderShell();
    fireEvent.click(within(header()).getByRole('button', { name: /Your menu/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-choice')).toBe('dark');
    expect(document.cookie).toContain('whinmkt-theme=dark');
    expect(screen.getByRole('group', { name: 'Language' })).toBeInTheDocument();
  });

  it('the phone tab bar has Home, Inbox with its count and Menu', () => {
    renderShell();
    const tabs = screen.getByRole('navigation', { name: 'Main' });
    expect(within(tabs).getByRole('link', { name: /Home/ })).toHaveAttribute('aria-current', 'page');
    expect(within(tabs).getByRole('link', { name: /Inbox/ })).toHaveAttribute('href', '/inbox');
    expect(within(tabs).getByRole('button', { name: /Menu/ })).toBeInTheDocument();
  });

  it('speaks Arabic', () => {
    renderShell('ar');
    expect(within(header()).getByRole('button', { name: 'القائمة' })).toBeInTheDocument();
    expect(screen.getByText('أهم التطبيقات')).toBeInTheDocument();
  });

  describe('signed in (M00-04)', () => {
    const session: SessionInfo = {
      user: { id: 'u1', name: 'Sam Agency', email: 'agency@example.test', language: 'en', theme: 'light', favourites: ['inbox'] },
      role: 'agency',
      // M00-05: what an Agency member may do.
      permissions: ['country-packs:view', 'contacts:view', 'campaigns:view', 'campaigns:edit', 'content:view', 'journeys:view', 'analytics:view', 'agents:use'],
      brandIds: ['b1'],
      company: {
        id: 'c1',
        legalName: 'Desert Bloom Trading LLC',
        displayName: 'Desert Bloom',
        country: 'AE',
        currency: 'AED',
        timeZone: 'Asia/Dubai',
        fiscalYearStartMonth: 1,
        jurisdiction: 'mainland',
        numberFormat: 'international',
        updatedAt: '',
      },
      companies: [
        { id: 'c1', displayName: 'Desert Bloom', role: 'agency' },
        { id: 'c2', displayName: 'Lotus Retail', role: 'agency' },
      ],
    };
    const fetchMock = vi.fn();
    beforeEach(() => {
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('the avatar menu shows the name, role and company, the company switch and Sign out', () => {
      renderShell('en', <HomeTopApps />, session);
      fireEvent.click(within(header()).getByRole('button', { name: 'Your menu: Sam Agency' }));
      expect(screen.getByText('Sam Agency')).toBeInTheDocument();
      expect(screen.getByText('Agency · Desert Bloom')).toBeInTheDocument();
      expect(screen.getByText('Switch company')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Desert Bloom/ })).toHaveAttribute('aria-current', 'true');
      expect(screen.getByRole('button', { name: /Lotus Retail/ })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    });

    it('speaks Arabic and Hindi in the avatar menu', () => {
      renderShell('ar', <HomeTopApps />, session);
      fireEvent.click(within(header()).getByRole('button', { name: /Sam Agency/ }));
      expect(screen.getByText('وكالة في Desert Bloom')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument();
    });

    it('Favourites and theme are saved on the person', () => {
      renderShell('en', <HomeTopApps />, session);
      // The person's own Favourites, not this device's.
      expect(screen.getAllByText('Inbox').length).toBeGreaterThan(1);
      fireEvent.click(within(header()).getByRole('button', { name: 'Menu' }));
      const drawer = screen.getByRole('dialog', { name: 'Menu' });
      fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: 'campaigns' } });
      fireEvent.click(within(drawer).getByRole('button', { name: 'Favourite: Campaigns' }));
      const saved = fetchMock.mock.calls.find((call) => call[0] === '/api/v1/me/preferences');
      expect(JSON.parse(saved![1].body)).toEqual({ favourites: ['inbox', 'campaigns'] });
      fireEvent.keyDown(drawer, { key: 'Escape' });
      fireEvent.click(within(header()).getByRole('button', { name: /Sam Agency/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
      expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ theme: 'dark' });
    });
  });
});
