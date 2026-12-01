'use client';

// The application shell (handbook chapter 6): the global header, the Menu drawer (app launcher),
// the phone bottom tab bar, a grouped link rail (a record-profile frame such as Settings), the
// Home greeting banner and a small popover for the avatar menu. Added in UI v4 Phase 2 (UI-03).
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ElementType,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../cx';
import { focusableIn, trapTab } from '../dom';
import { Icon, type Hue, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { useScrollingStrip } from '../strip';
import { AppIcon } from './brand';
import { IconButton } from './buttons';

type LinkAs = { linkAs?: ElementType };

/**
 * The white global header (handbook §6): a 3 px brand line on top, 64 px, sticky. Start to end:
 * `start` (Menu pill, logo), the centred `search`, then `end` (company, Inbox, bell, avatar).
 */
export function AppHeader(props: {
  start: ReactNode;
  search?: ReactNode;
  end: ReactNode;
  className?: string;
}) {
  return (
    <header className={cx('topbar', 'app-header', props.className)}>
      <div className="app-header-start">{props.start}</div>
      <div className="app-header-search">{props.search}</div>
      <div className="app-header-end">{props.end}</div>
    </header>
  );
}

/** The "Menu" pill (icon + word) that opens the Menu drawer. */
export function MenuPill(props: {
  label: string;
  expanded: boolean;
  controls?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="menu-pill"
      aria-expanded={props.expanded}
      aria-controls={props.controls}
      aria-haspopup="dialog"
      onClick={props.onClick}
    >
      <Icon name="menu" size={18} />
      <span>{props.label}</span>
    </button>
  );
}

/** An icon button in the header with a count badge (Inbox: red count). */
export function BadgeIconLink(
  props: LinkAs & {
    icon: IconName;
    label: string;
    href: string;
    count?: number;
    current?: boolean;
  },
) {
  const Link = props.linkAs ?? 'a';
  const count = props.count ?? 0;
  return (
    <Link
      className="icon-button plain badge-icon"
      href={props.href}
      title={props.label}
      aria-current={props.current ? 'page' : undefined}
    >
      {/* The name comes from this text, so the visible count never contradicts it (WCAG 2.5.3). */}
      <span className="sr-only">{count > 0 ? `${props.label} (${count})` : props.label}</span>
      <Icon name={props.icon} size={18} />
      {count > 0 && (
        <span className="count-dot num" aria-hidden="true">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}

export type LauncherEntry = {
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  hue: Hue;
  href?: string;
  /** Pinned to Favourites. */
  starred?: boolean;
  /** Not built yet: shown to admins as a preview, with this chip, and not openable. */
  preview?: string;
  /** The page you are on (marked in the list). */
  current?: boolean;
  /** False for tasks (New customer…): no star. */
  pinnable?: boolean;
};

export type LauncherSection = {
  id: string;
  label: string;
  entries: LauncherEntry[];
  /** Never collapses (e.g. Starred, search results), even when the drawer is collapsible. */
  alwaysOpen?: boolean;
  /** The coloured tile on a collapsible section's row (design A). */
  icon?: IconName;
  hue?: Hue;
};

/**
 * The Menu drawer (handbook §6): from the start side, with a search field, then sections
 * (Favourites, Recently used, the app groups) of app tiles · name · hint · star. ↑ ↓ move between
 * apps, Escape closes, Tab stays inside, focus returns to the Menu pill.
 */
export function MenuDrawer(
  props: LinkAs & {
    id?: string;
    open: boolean;
    onClose: () => void;
    title: string;
    searchLabel: string;
    query: string;
    onQuery: (query: string) => void;
    sections: LauncherSection[];
    /**
     * Makes the sections collapsible: the ids of the open ones. Left out, every section shows its
     * entries as before.
     */
    openSectionIds?: string[];
    onToggleSection?: (id: string) => void;
    /** Shown when the search finds nothing. */
    noResults: ReactNode;
    starLabel: (entry: LauncherEntry) => string;
    onToggleStar?: (entry: LauncherEntry) => void;
    onPick: (entry: LauncherEntry) => void;
    /** Below the sections, e.g. a link to the preferences. */
    footer?: ReactNode;
  },
) {
  const labels = useUiLabels();
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const { open } = props;

  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement as HTMLElement | null;
    search.current?.focus();
    return () => {
      if (trigger?.isConnected) trigger.focus();
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;
  const Link = props.linkAs ?? 'a';

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const root = panel.current;
    if (!root) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const apps = [...root.querySelectorAll<HTMLElement>('.launcher-open')].filter(
        (app) => !app.closest('[hidden]'),
      );
      if (apps.length === 0) return;
      event.preventDefault();
      const index = apps.indexOf(document.activeElement as HTMLElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = index < 0 ? (step > 0 ? 0 : apps.length - 1) : index + step;
      apps[(next + apps.length) % apps.length]!.focus();
      return;
    }
    trapTab(event, root);
  }

  const empty = props.sections.every((section) => section.entries.length === 0);

  return createPortal(
    <div
      className="scrim launcher-scrim"
      onMouseDown={(event) => event.target === event.currentTarget && props.onClose()}
    >
      <div
        ref={panel}
        id={props.id}
        className="launcher"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="launcher-head">
          <h2 id={titleId} className="h2">
            {props.title}
          </h2>
          <IconButton icon="close" label={labels.close} tone="plain" onClick={props.onClose} />
        </div>
        <label className="launcher-search">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            value={props.query}
            placeholder={props.searchLabel}
            aria-label={props.searchLabel}
            onChange={(event) => props.onQuery(event.target.value)}
          />
        </label>
        <div className="launcher-body">
          {empty ? (
            <div className="launcher-empty" role="status">
              {props.noResults}
            </div>
          ) : (
            props.sections
              .filter((section) => section.entries.length > 0)
              .map((section) => {
                const collapsible = props.openSectionIds !== undefined && !section.alwaysOpen;
                const isOpen = !collapsible || props.openSectionIds!.includes(section.id);
                const listId = `${titleId}-${section.id}-list`;
                return (
                  <section key={section.id} aria-labelledby={`${titleId}-${section.id}`}>
                    <h3 className="launcher-group" id={`${titleId}-${section.id}`}>
                      {collapsible ? (
                        <button
                          type="button"
                          className={cx('launcher-toggle', isOpen && 'is-open')}
                          aria-expanded={isOpen}
                          aria-controls={listId}
                          onClick={() => props.onToggleSection?.(section.id)}
                        >
                          {section.icon && (
                            <AppIcon icon={section.icon} hue={section.hue ?? 'slate'} size="sm" />
                          )}
                          <span className="launcher-toggle-name">{section.label}</span>
                          <span className="launcher-count num" aria-hidden="true">
                            {section.entries.length}
                          </span>
                          <Icon name="next" className="launcher-chevron" />
                        </button>
                      ) : (
                        section.label
                      )}
                    </h3>
                    <ul
                      className={cx('launcher-list', collapsible && 'is-nested')}
                      id={listId}
                      hidden={!isOpen}
                    >
                      {section.entries.map((entry) => (
                        <li
                          key={`${section.id}-${entry.id}`}
                          className={cx('launcher-row', entry.current && 'is-current')}
                        >
                          {entry.preview || !entry.href ? (
                            <span className="launcher-open is-preview" tabIndex={-1}>
                              {!collapsible && (
                                <AppIcon icon={entry.icon} hue={entry.hue} size="sm" />
                              )}
                              <span className="launcher-text">
                                <span className="launcher-name">{entry.label}</span>
                                {!collapsible && entry.hint && (
                                  <span className="launcher-hint">{entry.hint}</span>
                                )}
                              </span>
                              {entry.preview && (
                                <span className="chip chip-neutral launcher-soon">
                                  {entry.preview}
                                </span>
                              )}
                            </span>
                          ) : (
                            <Link
                              className="launcher-open"
                              href={entry.href}
                              aria-current={entry.current ? 'page' : undefined}
                              onClick={() => props.onPick(entry)}
                            >
                              {!collapsible && (
                                <AppIcon icon={entry.icon} hue={entry.hue} size="sm" />
                              )}
                              <span className="launcher-text">
                                <span className="launcher-name">{entry.label}</span>
                                {!collapsible && entry.hint && (
                                  <span className="launcher-hint">{entry.hint}</span>
                                )}
                              </span>
                            </Link>
                          )}
                          {props.onToggleStar && !entry.preview && entry.pinnable !== false && (
                            <button
                              type="button"
                              className="launcher-star"
                              aria-pressed={entry.starred === true}
                              aria-label={props.starLabel(entry)}
                              title={props.starLabel(entry)}
                              onClick={() => props.onToggleStar?.(entry)}
                            >
                              <Icon name="star" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
          )}
        </div>
        {props.footer && <div className="launcher-foot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export type TabBarItem = {
  id: string;
  label: string;
  icon: IconName;
  href?: string;
  onClick?: () => void;
  count?: number;
  current?: boolean;
  expanded?: boolean;
};

/** The phone bottom tab bar (handbook §5): Home · Inbox (badge) · two apps · Menu. */
export function BottomTabBar(props: LinkAs & { label: string; items: TabBarItem[] }) {
  const Link = props.linkAs ?? 'a';
  return (
    <nav className="tab-bar" aria-label={props.label}>
      {props.items.map((item) => {
        const content = (
          <>
            <span className="tab-bar-icon">
              <Icon name={item.icon} size={20} />
              {(item.count ?? 0) > 0 && (
                <span className="count-dot num" aria-hidden="true">
                  {item.count! > 99 ? '99+' : item.count}
                </span>
              )}
            </span>
            {(item.count ?? 0) > 0 ? (
              <>
                <span className="tab-bar-label" aria-hidden="true">
                  {item.label}
                </span>
                <span className="sr-only">{`${item.label} (${item.count})`}</span>
              </>
            ) : (
              <span className="tab-bar-label">{item.label}</span>
            )}
          </>
        );
        return item.href ? (
          <Link
            key={item.id}
            href={item.href}
            className="tab-bar-item"
            aria-current={item.current ? 'page' : undefined}
          >
            {content}
          </Link>
        ) : (
          <button
            key={item.id}
            type="button"
            className="tab-bar-item"
            aria-expanded={item.expanded}
            onClick={item.onClick}
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}

export type NavRailGroup = {
  id: string;
  label: string;
  items: { id: string; label: string; href: string; icon?: IconName; current?: boolean }[];
};

/**
 * A record-profile frame's vertical rail of links, grouped under caption labels (Settings,
 * ui-guidelines §5). It becomes a horizontal strip on narrow screens, like the tab rail.
 */
export function NavRail(props: LinkAs & { label: string; groups: NavRailGroup[] }) {
  const Link = props.linkAs ?? 'a';
  return (
    <nav className="nav-rail" aria-label={props.label}>
      {props.groups.map((group) => (
        <div
          key={group.id}
          className="nav-rail-group"
          role="group"
          aria-labelledby={`rail-${group.id}`}
        >
          <div className="nav-rail-caption" id={`rail-${group.id}`}>
            {group.label}
          </div>
          {group.items.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className="nav-rail-link"
              aria-current={item.current ? 'page' : undefined}
            >
              {item.icon && <Icon name={item.icon} />}
              <span>{item.label}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

/** A strip of links under a page header (a Settings page's own sub-pages). */
export function NavStrip(
  props: LinkAs & {
    label: string;
    items: { id: string; label: string; href: string; current?: boolean }[];
  },
) {
  const Link = props.linkAs ?? 'a';
  const strip = useRef<HTMLElement>(null);
  useScrollingStrip(strip, props.items.find((item) => item.current)?.id);
  return (
    <nav ref={strip} className="tabs nav-strip" aria-label={props.label}>
      {props.items.map((item) => (
        <Link key={item.id} href={item.href} aria-current={item.current ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Home's greeting banner (handbook §6): the brand gradient, a date eyebrow, "Good morning,
 * <first name>", the company name and the quick actions as glass pills.
 */
export function HomeBanner(props: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  actionsLabel?: string;
}) {
  return (
    <section className="home-banner" aria-labelledby="home-banner-title">
      <div className="home-banner-text">
        <p className="home-banner-eyebrow">{props.eyebrow}</p>
        <h1 id="home-banner-title" className="home-banner-title">
          {props.title}
        </h1>
        {props.subtitle && <p className="home-banner-subtitle">{props.subtitle}</p>}
      </div>
      {props.actions && (
        <div className="home-banner-actions" role="group" aria-label={props.actionsLabel}>
          {props.actions}
        </div>
      )}
    </section>
  );
}

/** A glass pill on the Home banner (a quick action or "Inbox (57)"). */
export function BannerPill(
  props: LinkAs & { href: string; icon: IconName; label: string; count?: number },
) {
  const Link = props.linkAs ?? 'a';
  return (
    <Link className="banner-pill" href={props.href}>
      <Icon name={props.icon} />
      <span>
        {props.label}
        {props.count !== undefined && <span className="num"> ({props.count})</span>}
      </span>
    </Link>
  );
}

/**
 * Home's navy hero (HM, owner request 25 Nov 2026, as WHIN HR): a full-width band with the date in
 * gold capitals, the greeting, one summary sentence, one big count that links on, and the quick
 * actions as glass pills on the end side. The Top apps card overlaps its lower edge.
 */
export function HomeHero(
  props: LinkAs & {
    eyebrow: string;
    title: string;
    /** The company's name; shown on phones only (the top bar has it elsewhere). */
    subtitle?: string;
    summary?: string;
    count?: { label: string; value: number; href: string };
    actions?: ReactNode;
    actionsLabel?: string;
  },
) {
  const Link = props.linkAs ?? 'a';
  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-inner">
        <div className="home-hero-text">
          <p className="home-hero-eyebrow">{props.eyebrow}</p>
          <h1 id="home-hero-title" className="home-hero-title">
            {props.title}
          </h1>
          {props.subtitle && <p className="home-hero-company">{props.subtitle}</p>}
          {props.summary && <p className="home-hero-summary">{props.summary}</p>}
          {props.count && (
            <Link className="home-hero-count" href={props.count.href}>
              <span className="home-hero-count-label">{props.count.label}</span>{' '}
              <span className="home-hero-count-value num">{props.count.value}</span>
            </Link>
          )}
        </div>
        {props.actions && (
          <div className="home-hero-actions" role="group" aria-label={props.actionsLabel}>
            {props.actions}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The wide "Your top apps" card that overlaps the hero's lower edge: the title and a link on the
 * start side, large app tiles (`AppTile`) on the end side; 6 across on desktop, 3 below.
 */
export function TopAppsCard(props: {
  title: string;
  /** The "Pin favourites" link. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="top-apps" aria-labelledby="top-apps-title">
      <div className="top-apps-head">
        <h2 id="top-apps-title" className="top-apps-title">
          {props.title}
        </h2>
        {props.action}
      </div>
      <div className="top-apps-tiles" role="group" aria-label={props.title}>
        {props.children}
      </div>
    </section>
  );
}

/** A large app tile in the Top apps card: a link (`href`) or a button (`onOpen`); `neutral` is the "All apps" tile. */
export function AppTile(
  props: LinkAs & {
    name: string;
    icon: IconName;
    hue?: Hue;
    href?: string;
    onOpen?: () => void;
  },
) {
  const content = (
    <>
      <span className={cx('app-tile-icon', props.hue ? `hue-${props.hue}` : 'app-tile-neutral')}>
        <span className="app-tile-glyph">
          <Icon name={props.icon} size={32} />
        </span>
      </span>
      <span className="app-tile-name">{props.name}</span>
    </>
  );
  if (props.href) {
    const Link = props.linkAs ?? 'a';
    return (
      <Link className="app-tile" href={props.href}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" className="app-tile" onClick={props.onOpen}>
      {content}
    </button>
  );
}

/**
 * A button that opens a small panel under it (the avatar menu): Escape or a click outside closes
 * it and focus returns to the button; Tab stays inside while it is open.
 */
export function Popover(props: {
  trigger: (attributes: {
    'aria-expanded': boolean;
    'aria-controls': string | undefined;
    'aria-haspopup': 'dialog';
    onClick: () => void;
  }) => ReactNode;
  label: string;
  children: (close: () => void) => ReactNode;
  className?: string;
  align?: 'end' | 'start';
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const panelId = useId();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) {
      // Closed from inside (Escape, a choice): focus goes back to the button. A click outside
      // keeps the focus where it went.
      const active = document.activeElement;
      if (wasOpen.current && (active === document.body || box.current?.contains(active))) {
        box.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
      }
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    const root = panel.current;
    if (root) (focusableIn(root)[0] ?? root).focus();
    const outside = (event: PointerEvent) =>
      !box.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div className={cx('popover-anchor', props.className)} ref={box}>
      {props.trigger({
        'aria-expanded': open,
        'aria-controls': open ? panelId : undefined,
        'aria-haspopup': 'dialog',
        onClick: () => setOpen((before) => !before),
      })}
      {open && (
        <div
          ref={panel}
          id={panelId}
          role="dialog"
          aria-label={props.label}
          tabIndex={-1}
          className={cx('popover', props.align === 'start' && 'popover-start')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (panel.current) trapTab(event, panel.current);
          }}
        >
          {props.children(close)}
        </div>
      )}
    </div>
  );
}
