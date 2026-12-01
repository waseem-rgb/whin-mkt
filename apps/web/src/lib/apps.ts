// The WHIN-MKT app registry (handbook §6; PRODUCT_PLAN §4): every app of the Menu with its group,
// icon and hue. The Menu drawer, header search, Home's top apps and the phone tab bar all read this
// one list. An app shows as "Coming soon" until the story that builds it sets `delivered: true`.
import type { Hue, IconName } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

/** The flow, in order: My work, then Plan → Create → Audience → Channels → Automate → Insights. */
export const APP_GROUPS = ['my-work', 'plan', 'create', 'audience', 'channels', 'automate', 'insights', 'administration'] as const;
export type AppGroup = (typeof APP_GROUPS)[number];

export type MktApp = {
  id: string;
  group: AppGroup;
  icon: IconName;
  hue: Hue;
  href: string;
  /** Built and openable. False: shown as "Coming soon", not openable. */
  delivered: boolean;
};

/** Order inside a group is the Menu's order. Icons and hues follow the prototype. */
export const APPS: readonly MktApp[] = [
  { id: 'home', group: 'my-work', icon: 'home', hue: 'blue', href: '/', delivered: true },
  { id: 'inbox', group: 'my-work', icon: 'inbox', hue: 'blue', href: '/inbox', delivered: true },
  { id: 'agents', group: 'my-work', icon: 'ai', hue: 'violet', href: '/agents', delivered: false },
  { id: 'plan', group: 'plan', icon: 'mkt-plan', hue: 'indigo', href: '/plan', delivered: false },
  { id: 'budget', group: 'plan', icon: 'expenses', hue: 'amber', href: '/budget', delivered: false },
  { id: 'campaigns', group: 'plan', icon: 'announce', hue: 'blue', href: '/campaigns', delivered: false },
  { id: 'content', group: 'create', icon: 'empty', hue: 'teal', href: '/content', delivered: false },
  { id: 'email', group: 'create', icon: 'mail', hue: 'blue', href: '/email', delivered: false },
  { id: 'forms', group: 'create', icon: 'document', hue: 'indigo', href: '/forms', delivered: false },
  { id: 'audience', group: 'audience', icon: 'customers', hue: 'green', href: '/audience', delivered: false },
  { id: 'website', group: 'audience', icon: 'mkt-website', hue: 'teal', href: '/website', delivered: false },
  { id: 'messaging', group: 'channels', icon: 'comment', hue: 'green', href: '/messaging', delivered: false },
  { id: 'social', group: 'channels', icon: 'mkt-social', hue: 'rose', href: '/social', delivered: false },
  { id: 'ads', group: 'channels', icon: 'theme-system', hue: 'amber', href: '/ads', delivered: false },
  { id: 'journeys', group: 'automate', icon: 'bank-rules', hue: 'violet', href: '/journeys', delivered: false },
  { id: 'leads', group: 'automate', icon: 'mkt-leads', hue: 'green', href: '/leads', delivered: false },
  { id: 'events', group: 'automate', icon: 'mkt-events', hue: 'rose', href: '/events', delivered: false },
  { id: 'loyalty', group: 'automate', icon: 'mkt-loyalty', hue: 'amber', href: '/loyalty', delivered: false },
  { id: 'surveys', group: 'automate', icon: 'mkt-surveys', hue: 'teal', href: '/surveys', delivered: false },
  { id: 'analytics', group: 'insights', icon: 'reports', hue: 'amber', href: '/analytics', delivered: false },
  { id: 'country-packs', group: 'administration', icon: 'users-roles', hue: 'slate', href: '/settings/country-packs', delivered: false },
  { id: 'settings', group: 'administration', icon: 'settings', hue: 'slate', href: '/settings', delivered: false },
];

/** The prototype's default Favourites, used until the person picks their own. */
export const DEFAULT_FAVOURITES = ['campaigns', 'messaging', 'journeys', 'audience', 'analytics', 'budget', 'agents'];

export const appLabelKey = (app: MktApp) => `app.${app.id}` as MessageKey;
export const appHintKey = (app: MktApp) => `appHint.${app.id}` as MessageKey;
export const appGroupKey = (group: AppGroup) => `appGroup.${group}` as MessageKey;

export function appById(id: string): MktApp | undefined {
  return APPS.find((app) => app.id === id);
}

/** The app a page belongs to: the longest href that matches the path. */
export function appOfPath(pathname: string, apps: readonly MktApp[] = APPS): MktApp | undefined {
  return apps
    .filter((app) => (app.href === '/' ? pathname === '/' : pathname === app.href || pathname.startsWith(`${app.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** Saved Favourites, keeping only known apps, in the saved order; the defaults when none saved. */
export function favouritesFrom(saved: string[] | null): MktApp[] {
  const ids = [...new Set(saved ?? DEFAULT_FAVOURITES)];
  return ids.map((id) => appById(id)).filter((app): app is MktApp => Boolean(app));
}

/** The two phone tabs between Inbox and Menu: the first two openable Favourites. */
export function tabBarApps(favourites: MktApp[]): MktApp[] {
  return favourites.filter((app) => app.delivered && app.id !== 'home' && app.id !== 'inbox').slice(0, 2);
}

/** Case-insensitive match on the name or the hint, in the screen's language. */
export function matches(entry: { label: string; hint?: string }, query: string): boolean {
  const text = query.trim().toLocaleLowerCase();
  if (!text) return true;
  return entry.label.toLocaleLowerCase().includes(text) || (entry.hint ?? '').toLocaleLowerCase().includes(text);
}
