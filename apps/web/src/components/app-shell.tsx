'use client';

import {
  AppHeader,
  Avatar,
  BadgeIconLink,
  BottomTabBar,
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
import { LanguageSwitch } from '@/components/language-switch';
import { useI18n } from '@/i18n/i18n-provider';
import { applyTheme, type Theme, THEMES } from '@/lib/appearance';
import {
  APP_GROUPS,
  type AppGroup,
  appGroupKey,
  appHintKey,
  appLabelKey,
  APPS,
  appById,
  appOfPath,
  favouritesFrom,
  matches,
  type MktApp,
  tabBarApps,
} from '@/lib/apps';
import { readFavourites, readOpenGroup, saveFavourites, saveOpenGroup } from '@/lib/device-storage';

const MENU_ID = 'app-menu';

/** What pages may use from the shell: Favourites and opening the Menu. */
export type ShellState = {
  favourites: MktApp[];
  toggleFavourite: (id: string) => void;
  openMenu: () => void;
  inboxCount: number;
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
export function AppShell(props: { children: ReactNode; theme: Theme; inboxCount?: number }) {
  const { t } = useI18n();
  const pathname = usePathname() ?? '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Favourites live on this device until the person's own are saved with sign-in (M00-04).
  const [saved, setSaved] = useState<string[] | null>(null);
  useEffect(() => setSaved(readFavourites()), []);
  const favourites = useMemo(() => favouritesFrom(saved), [saved]);
  const inboxCount = props.inboxCount ?? 0;

  const toggleFavourite = useCallback(
    (id: string) => {
      const ids = favourites.map((app) => app.id);
      const next = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
      setSaved(next);
      saveFavourites(next);
    },
    [favourites],
  );

  const state: ShellState = { favourites, toggleFavourite, openMenu: () => setMenuOpen(true), inboxCount };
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

  return (
    <ShellContext.Provider value={state}>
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
              <BadgeIconLink linkAs={Link} icon="inbox" label={t('app.inbox')} href="/inbox" count={inboxCount} current={onInbox} />
              <AvatarMenu theme={props.theme} />
            </>
          }
        />
        <main className="page" id="main">
          {props.children}
        </main>
        <BottomTabBar linkAs={Link} label={t('shell.tabBar')} items={tabs} />
      </div>
      <AppMenu
        open={menuOpen}
        query={query}
        onQuery={setQuery}
        onClose={() => {
          setQuery('');
          setMenuOpen(false);
        }}
      />
    </ShellContext.Provider>
  );
}

/** The Menu drawer: Favourites first, then the app groups (one open at a time); search finds apps. */
function AppMenu(props: { open: boolean; query: string; onQuery: (query: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const shell = useShell();
  const pathname = usePathname() ?? '/';
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  useEffect(() => {
    // Opening the Menu shows the group of the page you are on, else the one opened last time.
    if (props.open) setOpenGroup(appOfPath(pathname)?.group ?? readOpenGroup());
  }, [props.open, pathname]);

  if (!shell) return null;
  const favouriteIds = shell.favourites.map((app) => app.id);
  const currentId = appOfPath(pathname)?.id;

  const entry = (app: MktApp): LauncherEntry => ({
    id: app.id,
    label: t(appLabelKey(app)),
    // Not built yet: no address (can't be opened) and "Coming soon" in the hint. Not whin-ui's
    // `preview`, which also hides the star, so a Favourite could never be removed.
    hint: app.delivered ? t(appHintKey(app)) : `${t('shell.comingSoon')} · ${t(appHintKey(app))}`,
    icon: app.icon,
    hue: app.hue,
    href: app.delivered ? app.href : undefined,
    starred: favouriteIds.includes(app.id),
    current: app.id === currentId,
  });

  const text = props.query.trim();
  const sections: LauncherSection[] = text
    ? [{ id: 'apps', label: t('shell.apps'), entries: APPS.map(entry).filter((e) => matches(e, text)), alwaysOpen: true }]
    : [
        { id: 'favourites', label: t('shell.favourites'), entries: shell.favourites.map(entry), alwaysOpen: true, icon: 'star', hue: 'amber' },
        ...APP_GROUPS.map((group) => ({
          id: group,
          label: t(appGroupKey(group)),
          ...GROUP_LOOK[group],
          entries: APPS.filter((app) => app.group === group).map(entry),
        })),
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
      onToggleStar={(item) => appById(item.id) && shell.toggleFavourite(item.id)}
      onPick={() => props.onClose()}
    />
  );
}

/** The avatar menu: theme (Light · Dark · System) and language. Name and sign-out come with M00-04. */
function AvatarMenu(props: { theme: Theme }) {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>(props.theme);
  const labels: Record<Theme, string> = { light: t('shell.themeLight'), dark: t('shell.themeDark'), system: t('shell.themeSystem') };
  return (
    <Popover
      label={t('shell.avatarMenu')}
      align="end"
      trigger={(attributes) => (
        <button type="button" className="avatar-button" title={t('shell.guest')} {...attributes}>
          <span className="sr-only">{`${t('shell.avatarMenu')}: ${t('shell.guest')}`}</span>
          <Avatar name={t('shell.guest')} />
        </button>
      )}
    >
      {() => (
        <div className="avatar-panel">
          <div className="avatar-name">{t('shell.guest')}</div>
          <div className="avatar-section">
            <p className="avatar-section-title">{t('shell.theme')}</p>
            <SegmentedControl
              label={t('shell.theme')}
              value={theme}
              options={THEMES.map((value) => ({ value, label: labels[value], icon: `theme-${value}` as const }))}
              onChange={(value) => {
                setTheme(value);
                applyTheme(value);
              }}
            />
            <p className="avatar-section-title">{t('language.label')}</p>
            <LanguageSwitch />
          </div>
        </div>
      )}
    </Popover>
  );
}
