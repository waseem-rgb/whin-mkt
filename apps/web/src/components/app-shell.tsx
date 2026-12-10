'use client';

import {
  AppHeader,
  Avatar,
  BadgeIconLink,
  Button,
  BottomTabBar,
  buttonClass,
  Icon,
  type LauncherEntry,
  type LauncherSection,
  MenuDrawer,
  MenuPill,
  Popover,
  SegmentedControl,
  type TabBarItem,
} from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { CopilotProvider, useCopilot } from '@/components/copilot/copilot';
import { LanguageSwitch } from '@/components/language-switch';
import { NoAccess } from '@/components/no-access';
import { NoticesBell } from '@/components/notices-bell';
import { SmartBack } from '@/components/smart-back';
import { useI18n } from '@/i18n/i18n-provider';
import { api, savePreferences } from '@/lib/api-client';
import { forgetCheckInData } from '@/lib/events';
import { applyTheme, type Theme, THEME_COOKIE, THEMES } from '@/lib/appearance';
import { type RoleKey, roleLabelKey, type SessionInfo } from '@/lib/session';
import { localeCookie } from '@/i18n/locale-basics';
import {
  APP_GROUPS,
  type AppGroup,
  appGroupKey,
  appHintKey,
  appLabelKey,
  APPS,
  appOfPath,
  appsFor,
  favouritesFrom,
  matches,
  type MktApp,
  tabBarApps,
} from '@/lib/apps';
import { can } from '@/lib/permissions';
import { readFavourites, readOpenGroup, saveFavourites, saveOpenGroup } from '@/lib/device-storage';

const MENU_ID = 'app-menu';

/** What pages may use from the shell: Favourites and opening the Menu. */
export type ShellState = {
  favourites: MktApp[];
  toggleFavourite: (id: string) => void;
  openMenu: () => void;
  inboxCount: number;
  /** M00-08: asks the API again how many requests wait for this person (after a decision). */
  refreshInbox: () => void;
};

const ShellContext = createContext<ShellState | null>(null);

export function useShell(): ShellState | null {
  return useContext(ShellContext);
}

/** The group's coloured tile in the Menu (collapsible sections). */
const GROUP_LOOK: Record<AppGroup, Pick<MktApp, 'icon' | 'hue'>> = {
  'my-work': { icon: 'home', hue: 'blue' },
  plan: { icon: 'mkt-plan', hue: 'indigo' },
  create: { icon: 'empty', hue: 'teal' },
  audience: { icon: 'customers', hue: 'green' },
  channels: { icon: 'comment', hue: 'green' },
  automate: { icon: 'bank-rules', hue: 'violet' },
  insights: { icon: 'reports', hue: 'amber' },
  administration: { icon: 'settings', hue: 'slate' },
};

/**
 * Every page of the app (handbook chapter 6, same shell as WHIN-Finance): the header (Menu pill,
 * WHIN MKT logo, app search, Inbox with its count, avatar menu with theme and language), the Menu
 * drawer, the page, and on phones (below 600 px) the bottom tab bar.
 */
export function AppShell(props: { children: ReactNode; theme: Theme; inboxCount?: number; session?: SessionInfo }) {
  const { t } = useI18n();
  const pathname = usePathname() ?? '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const signedIn = Boolean(props.session);
  // Favourites are saved on the person (M00-04), the same on every device. Until they choose their
  // own (or without a session), this device's list is used, else the default list.
  const personal = props.session?.user.favourites ?? null;
  const [saved, setSaved] = useState<string[] | null>(personal);
  useEffect(() => {
    if (personal === null) setSaved(readFavourites());
  }, [personal]);
  // M00-05: only apps the person may open (the API refuses the rest anyway).
  const session = props.session;
  // The Menu no longer has stars, so Home's Top apps and the phone tab bar use the fixed default list.
  const favourites = useMemo(() => favouritesFrom(null, session), [session]);
  // M00-08: what waits for this person's decision (GET /v1/inbox/count), fresh on every page.
  const [inboxCount, setInboxCount] = useState(props.inboxCount ?? 0);
  const refreshInbox = useCallback(() => {
    if (!signedIn) return;
    void api<{ count: number }>('/v1/inbox/count').then((result) => {
      if (result.ok) setInboxCount(result.data.count);
    });
  }, [signedIn]);
  useEffect(() => {
    refreshInbox();
  }, [pathname, refreshInbox]);

  // The device's language and theme cookies follow the person's saved choices, so the first page
  // after signing in elsewhere, and the API proxy, use them too.
  const language = props.session?.user.language;
  const theme = props.session?.user.theme;
  useEffect(() => {
    if (language) document.cookie = localeCookie(language);
    if (theme) document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  }, [language, theme]);

  const toggleFavourite = useCallback(
    (id: string) => {
      // From the whole saved list, so a Favourite hidden by the current role is not lost.
      const ids = favouritesFrom(saved).map((app) => app.id);
      const next = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
      setSaved(next);
      saveFavourites(next);
      if (signedIn) void savePreferences({ favourites: next });
    },
    [saved, signedIn],
  );

  const state: ShellState = { favourites, toggleFavourite, openMenu: () => setMenuOpen(true), inboxCount, refreshInbox };
  const pageApp = appOfPath(pathname);
  const onInbox = pageApp?.id === 'inbox';

  const tabs: TabBarItem[] = [
    { id: 'home', label: t('app.home'), icon: 'home', href: '/', current: pathname === '/' },
    { id: 'inbox', label: t('app.inbox'), icon: 'inbox', href: '/inbox', count: inboxCount, current: onInbox },
    ...tabBarApps(favourites).map((app) => ({
      id: app.id,
      label: t(appLabelKey(app)),
      icon: app.icon,
      href: app.href,
      current: pageApp?.id === app.id,
    })),
    { id: 'menu', label: t('shell.menu'), icon: 'menu', onClick: () => setMenuOpen(true), expanded: menuOpen },
  ];

  // M02-02: WHIN AI for people who may ask agents (agents:use).
  const copilot = Boolean(session && can(session, 'agents:use'));

  return (
    <ShellContext.Provider value={state}>
      <CopilotProvider enabled={copilot}>
      <a className="skip-link" href="#main">
        {t('shell.skip')}
      </a>
      <div className="app-frame">
        <AppHeader
          start={
            <>
              <MenuPill
                label={t('shell.menu')}
                expanded={menuOpen}
                controls={menuOpen ? MENU_ID : undefined}
                onClick={() => setMenuOpen(true)}
              />
              <Link className="logo-link" href="/" title={t('shell.homeLink')}>
                <MktLogo brand />
              </Link>
            </>
          }
          search={
            <button type="button" className="search-pill mkt-search-trigger" onClick={() => setMenuOpen(true)}>
              <Icon name="search" size={16} />
              <span>{t('shell.search')}</span>
            </button>
          }
          end={
            <>
              <button type="button" className="icon-button plain mkt-search-compact" title={t('shell.search')} onClick={() => setMenuOpen(true)}>
                <span className="sr-only">{t('shell.search')}</span>
                <Icon name="search" size={18} />
              </button>
 {copilot && <AskButton />}
              {/* M03-06: the bell (pacing alerts for people who see budgets). */}
              {session && can(session, 'budget:view') && <NoticesBell grouping={session.company?.numberFormat ?? 'international'} />}
              <BadgeIconLink linkAs={Link} icon="inbox" label={t('app.inbox')} href="/inbox" count={inboxCount} current={onInbox} />
              <AvatarMenu theme={props.theme} session={props.session} />
            </>
          }
        />
        <main className="page" id="main">
          {/* M00-05: an app the role may not open (e.g. a shared link) shows the no-permission state. */}
          {session && <SmartBack />}
          {session && !can(session, pageApp?.permission) ? <NoAccess session={session} /> : props.children}
        </main>
        <BottomTabBar linkAs={Link} label={t('shell.tabBar')} items={tabs} />
      </div>
      <AppMenu
        apps={session ? appsFor(session) : APPS}
        open={menuOpen}
        query={query}
        onQuery={setQuery}
        onClose={() => {
          setQuery('');
          setMenuOpen(false);
        }}
      />
      </CopilotProvider>
    </ShellContext.Provider>
  );
}

/**
 * The Menu drawer: Favourites first, then the app groups (one open at a time); search finds apps.
 * M00-05: only the apps the person may open; a group with none is left out.
 */
function AppMenu(props: { apps: readonly MktApp[]; open: boolean; query: string; onQuery: (query: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const shell = useShell();
  const copilot = useCopilot();
  const pathname = usePathname() ?? '/';
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  useEffect(() => {
    // Opening the Menu shows the group of the page you are on, else the one opened last time.
    if (props.open) setOpenGroup(appOfPath(pathname)?.group ?? readOpenGroup());
  }, [props.open, pathname]);

  if (!shell) return null;
  const currentId = appOfPath(pathname)?.id;

  const entry = (app: MktApp): LauncherEntry => ({
    id: app.id,
    label: t(appLabelKey(app)),
    // Not built yet: no address (can't be opened) and "Coming soon" in the hint.
    hint: app.delivered ? t(appHintKey(app)) : `${t('shell.comingSoon')} · ${t(appHintKey(app))}`,
    icon: app.icon,
    hue: app.hue,
    href: app.delivered ? app.href : undefined,
    current: app.id === currentId,
  });

  const text = props.query.trim();
  const sections: LauncherSection[] = text
    ? [{ id: 'apps', label: t('shell.apps'), entries: props.apps.map(entry).filter((e) => matches(e, text)), alwaysOpen: true }]
    : // No Favourites section or stars: the owner found them confusing in the Menu (7 Dec 2026).
      [
        ...APP_GROUPS.map((group) => ({
          id: group,
          label: t(appGroupKey(group)),
          ...GROUP_LOOK[group],
          entries: props.apps.filter((app) => app.group === group).map(entry),
        })).filter((section) => section.entries.length > 0),
      ];

  return (
    <MenuDrawer
      id={MENU_ID}
      linkAs={Link}
      open={props.open}
      onClose={props.onClose}
      title={t('shell.menu')}
      searchLabel={t('shell.menuSearch')}
      query={props.query}
      onQuery={props.onQuery}
      sections={sections}
      openSectionIds={openGroup ? [openGroup] : []}
      onToggleSection={(id) => {
        const next = openGroup === id ? null : id;
        setOpenGroup(next);
        saveOpenGroup(next);
      }}
      noResults={t('shell.menuNoResults', { query: text })}
      starLabel={(item) => t('shell.starLabel', { app: item.label })}
      onPick={() => props.onClose()}
      footer={copilot.enabled && text ? (
        <Button
          variant="outline"
          icon="assistant"
          block
          onClick={() => {
            props.onClose();
            copilot.open(text);
          }}
        >
          {t('copilot.searchAsk', { query: text })}
        </Button>
      ) : undefined}
    />
  );
}

/** M02-02: the header's Ask button (WHIN AI). */
function AskButton() {
  const { t } = useI18n();
  const copilot = useCopilot();
  return (
    <button type="button" className="icon-button plain mkt-ask-button" aria-label={t('copilot.askTitle')} title={`${t('copilot.askTitle')} · ${t('copilot.keyHint')}`} onClick={() => copilot.open()}>
      <Icon name="assistant" size={18} />
      <span className="mkt-ask-label" aria-hidden="true">{t('copilot.ask')}</span>
    </button>
  );
}

/** The avatar menu: who is signed in (name, role, company), company switch, theme, language, Sign out. */
function AvatarMenu(props: { theme: Theme; session?: SessionInfo }) {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>(props.theme);
  const [busy, setBusy] = useState(false);
  const labels: Record<Theme, string> = { light: t('shell.themeLight'), dark: t('shell.themeDark'), system: t('shell.themeSystem') };
  const session = props.session;
  const name = session?.user.name ?? t('shell.guest');
  const roleName = (role: RoleKey | null) => (role ? t(roleLabelKey(role)) : '');

  async function switchCompany(companyId: string) {
    setBusy(true);
    const result = await api('/v1/session/company', { method: 'PUT', body: { companyId } });
    // CW1: guest lists kept for the check-in app belong to the other company.
    if (result.ok) await forgetCheckInData().catch(() => undefined);
    // A full reload: every page shows the other company's data from the start.
    if (result.ok) window.location.assign('/');
    else setBusy(false);
  }

  async function signOut() {
    setBusy(true);
    await api('/auth/sign-out', { method: 'POST', body: {} });
    // CW1: no guest list stays on the device after sign-out.
    await forgetCheckInData().catch(() => undefined);
    window.location.assign('/sign-in');
  }

  return (
    <Popover
      label={t('shell.avatarMenu')}
      align="end"
      trigger={(attributes) => (
        <button type="button" className="avatar-button" title={name} {...attributes}>
          <span className="sr-only">{`${t('shell.avatarMenu')}: ${name}`}</span>
          <Avatar name={name} />
        </button>
      )}
    >
      {() => (
        <div className="avatar-panel">
          <div className="avatar-who">
            <div className="avatar-name">{name}</div>
            {session && (
              <>
                <div className="avatar-detail">{session.user.email}</div>
                <div className="avatar-detail">
                  {session.company ? t('shell.roleAtCompany', { role: roleName(session.role), company: session.company.displayName }) : t('shell.noCompany')}
                </div>
              </>
            )}
          </div>
          {session && session.companies.length > 1 && (
            <div className="avatar-section">
              <p className="avatar-section-title">{t('shell.switchCompany')}</p>
              <ul className="avatar-companies">
                {session.companies.map((company) => {
                  const current = company.id === session.company?.id;
                  return (
                    <li key={company.id}>
                      <button
                        type="button"
                        className="avatar-company"
                        aria-current={current ? 'true' : undefined}
                        disabled={busy || current}
                        onClick={() => void switchCompany(company.id)}
                      >
                        <span>{company.displayName}</span>
                        <span className="avatar-detail">{current ? t('shell.currentCompany') : roleName(company.role)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="avatar-section">
            <p className="avatar-section-title">{t('shell.theme')}</p>
            <SegmentedControl
              label={t('shell.theme')}
              value={theme}
              options={THEMES.map((value) => ({ value, label: labels[value], icon: `theme-${value}` as const }))}
              onChange={(value) => {
                setTheme(value);
                applyTheme(value);
                if (session) void savePreferences({ theme: value });
              }}
            />
            <p className="avatar-section-title">{t('language.label')}</p>
            <LanguageSwitch save={Boolean(session)} />
          </div>
          {session && (
            <div className="avatar-section">
              {/* M00-11: the person's own password. */}
              {session.platformAdmin && (
                <Link className={buttonClass('outline', 'md', 'btn-block')} href="/platform">
                  <Icon name="settings" size={18} />
                  {t('shell.platformAdmin')}
                </Link>
              )}
              <Link className={buttonClass('outline', 'md', 'btn-block')} href="/account/password">
                <Icon name="lock" size={18} />
                {t('account.menu.changePassword')}
              </Link>
              <Button icon="signout" block loading={busy} onClick={() => void signOut()}>
                {t('shell.signOut')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}
