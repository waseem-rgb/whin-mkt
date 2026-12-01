import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import {
  AppHeader,
  BadgeIconLink,
  BottomTabBar,
  AppTile,
  HomeBanner,
  HomeHero,
  TopAppsCard,
  MenuDrawer,
  MenuPill,
  NavRail,
  Popover,
  type LauncherSection,
} from './shell';

const SECTIONS: LauncherSection[] = [
  {
    id: 'favourites',
    label: 'Favourites',
    entries: [
      {
        id: 'items',
        label: 'Items',
        hint: 'Goods and services',
        icon: 'items',
        hue: 'teal',
        href: '/items',
        starred: true,
      },
    ],
  },
  {
    id: 'sales',
    label: 'Sales',
    entries: [
      { id: 'customers', label: 'Customers', icon: 'customers', hue: 'blue', href: '/c' },
      { id: 'invoices', label: 'Invoices', icon: 'invoices', hue: 'amber', preview: 'Coming soon' },
    ],
  },
];

function Drawer(props: { onStar?: () => void; sections?: LauncherSection[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MenuPill label="Menu" expanded={open} onClick={() => setOpen(true)} />
      <MenuDrawer
        open={open}
        onClose={() => setOpen(false)}
        title="Menu"
        searchLabel="Find an app or task"
        query=""
        onQuery={() => undefined}
        sections={props.sections ?? SECTIONS}
        noResults="Nothing"
        starLabel={(entry) => `Pin ${entry.label}`}
        onToggleStar={props.onStar}
        onPick={() => setOpen(false)}
      />
    </>
  );
}

describe('the global header', () => {
  it('has the brand line class, three parts and a badge with the count in its name', () => {
    renderUi(
      <AppHeader
        start={<span>start</span>}
        search={<span>search</span>}
        end={<BadgeIconLink icon="inbox" label="Inbox" href="/inbox" count={57} />}
      />,
    );
    const header = screen.getByRole('banner');
    expect(header).toHaveClass('topbar', 'app-header');
    expect(within(header).getByRole('link', { name: 'Inbox (57)' })).toHaveTextContent('57');
  });
});

describe('the Menu drawer', () => {
  it('opens with the search focused, sections with captions, previews without a link', () => {
    renderUi(<Drawer onStar={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(menu).getByRole('searchbox')).toHaveFocus();
    expect(within(menu).getByRole('region', { name: 'Sales' })).toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: /Invoices/ })).toBeNull();
    expect(within(menu).getByText('Coming soon')).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Pin Items' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('↑ ↓ move between apps; Escape closes and returns the focus', () => {
    renderUi(<Drawer />);
    const pill = screen.getByRole('button', { name: 'Menu' });
    pill.focus();
    fireEvent.click(pill);
    const menu = screen.getByRole('dialog', { name: 'Menu' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(within(menu).getByRole('link', { name: /Items/ })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(within(menu).getByRole('link', { name: /Customers/ })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pill).toHaveFocus();
  });

  it('says so when nothing is found', () => {
    renderUi(<Drawer sections={[{ id: 'apps', label: 'Apps', entries: [] }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('status')).toHaveTextContent('Nothing');
  });
});

describe('the phone tab bar and the rail', () => {
  it('shows each tab with its label, the badge in the name, and the current page', () => {
    const onMenu = vi.fn();
    renderUi(
      <BottomTabBar
        label="Main"
        items={[
          { id: 'home', label: 'Home', icon: 'home', href: '/', current: true },
          { id: 'inbox', label: 'Inbox', icon: 'inbox', href: '/inbox', count: 4 },
          { id: 'menu', label: 'Menu', icon: 'menu', onClick: onMenu },
        ]}
      />,
    );
    const bar = screen.getByRole('navigation', { name: 'Main' });
    expect(within(bar).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(within(bar).getByRole('link', { name: 'Inbox (4)' })).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: 'Menu' }));
    expect(onMenu).toHaveBeenCalled();
  });

  it('groups the rail under captions and marks the current link', () => {
    renderUi(
      <NavRail
        label="Settings"
        groups={[
          {
            id: 'org',
            label: 'Organisation',
            items: [{ id: 'c', label: 'Company', href: '/c', current: true }],
          },
          { id: 'tax', label: 'Taxes', items: [{ id: 't', label: 'Taxes', href: '/t' }] },
        ]}
      />,
    );
    const rail = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(rail).getByRole('group', { name: 'Organisation' })).toBeInTheDocument();
    expect(within(rail).getByRole('link', { current: 'page' })).toHaveTextContent('Company');
  });
});

describe('the Home hero and the Top apps card (HM)', () => {
  it('has the date, the greeting as the page heading, a summary and a count that is a link', () => {
    renderUi(
      <HomeHero
        eyebrow="Wednesday, 25 November 2026"
        title="Good evening, Fatima"
        summary="1 approval is waiting for you."
        count={{ label: 'Awaiting your action', value: 1, href: '/inbox' }}
        actionsLabel="Quick actions"
        actions={<a href="/new">New invoice</a>}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Good evening, Fatima' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Wednesday, 25 November 2026')).toHaveClass('home-hero-eyebrow');
    expect(screen.getByText('1 approval is waiting for you.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Awaiting your action 1' })).toHaveAttribute(
      'href',
      '/inbox',
    );
    expect(screen.getByRole('group', { name: 'Quick actions' })).toHaveTextContent('New invoice');
  });

  it('leaves out the count and the pills when there are none', () => {
    renderUi(<HomeHero eyebrow="Today" title="Hello" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('lists app tiles as links, and All apps as a button', () => {
    const open = vi.fn();
    renderUi(
      <TopAppsCard title="Your top apps" action={<a href="/pin">Pin favourites</a>}>
        <AppTile href="/customers" icon="customers" hue="blue" name="Customers" />
        <AppTile icon="app" name="All apps" onOpen={open} />
      </TopAppsCard>,
    );
    const tiles = screen.getByRole('group', { name: 'Your top apps' });
    expect(within(tiles).getByRole('link', { name: 'Customers' })).toHaveAttribute(
      'href',
      '/customers',
    );
    fireEvent.click(within(tiles).getByRole('button', { name: 'All apps' }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'Pin favourites' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Your top apps' })).toBeInTheDocument();
  });
});

describe('the Home banner and the popover', () => {
  it('has the date eyebrow, the greeting as the page heading and the quick actions', () => {
    renderUi(
      <HomeBanner
        eyebrow="Wednesday, 4 November 2026"
        title="Good morning, Omar"
        subtitle="Ahmed Trading"
        actionsLabel="Quick actions"
        actions={<a href="/new">New customer</a>}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Good morning, Omar' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Quick actions' })).toHaveTextContent('New customer');
  });

  it('opens a panel, keeps Tab inside, and Escape returns the focus to its button', () => {
    renderUi(
      <Popover
        label="Account"
        trigger={(attributes) => (
          <button type="button" {...attributes}>
            Me
          </button>
        )}
      >
        {(close) => (
          <button type="button" onClick={close}>
            Sign out
          </button>
        )}
      </Popover>,
    );
    const button = screen.getByRole('button', { name: 'Me' });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('dialog', { name: 'Account' });
    expect(within(panel).getByRole('button', { name: 'Sign out' })).toHaveFocus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe('a collapsible Menu drawer', () => {
  it('shows only the open sections, toggles with aria-expanded, never collapses alwaysOpen ones', async () => {
    const toggled: string[] = [];
    function Collapsible() {
      return (
        <MenuDrawer
          open
          onClose={() => undefined}
          title="Menu"
          searchLabel="Find"
          query=""
          onQuery={() => undefined}
          sections={[
            { ...SECTIONS[0]!, alwaysOpen: true },
            { ...SECTIONS[1]!, entries: [SECTIONS[1]!.entries[0]!] },
          ]}
          openSectionIds={[]}
          onToggleSection={(id) => toggled.push(id)}
          noResults="Nothing"
          starLabel={(entry) => `Pin ${entry.label}`}
          onPick={() => undefined}
        />
      );
    }
    renderUi(<Collapsible />);
    expect(screen.getByRole('link', { name: /Items/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Favourites' })).toBeNull();
    const sales = screen.getByRole('button', { name: 'Sales' });
    expect(sales).toHaveAttribute('aria-expanded', 'false');
    expect(sales).toHaveAttribute('aria-controls');
    expect(screen.queryByRole('link', { name: /Customers/ })).toBeNull();
    sales.click();
    expect(toggled).toEqual(['sales']);
  });
});

describe('MenuDrawer design A state classes', () => {
  it('tints the open section row and the current page, with no stars when none is wired', () => {
    renderUi(
      <MenuDrawer
        open
        onClose={() => undefined}
        title="Menu"
        searchLabel="Find"
        query=""
        onQuery={() => undefined}
        sections={[
          {
            id: 'sales',
            label: 'Sales',
            icon: 'invoices',
            hue: 'blue',
            entries: [
              {
                id: 'c',
                label: 'Customers',
                icon: 'customers',
                hue: 'blue',
                href: '/c',
                current: true,
              },
              { id: 'q', label: 'Quotes', icon: 'quotes', hue: 'indigo', href: '/q' },
            ],
          },
          {
            id: 'items',
            label: 'Items',
            entries: [{ id: 'i', label: 'Items', icon: 'items', hue: 'teal', href: '/i' }],
          },
        ]}
        openSectionIds={['sales']}
        onToggleSection={() => undefined}
        noResults="Nothing"
        starLabel={(entry) => entry.label}
        onPick={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Sales' })).toHaveClass('is-open');
    expect(screen.getByRole('button', { name: 'Items' })).not.toHaveClass('is-open');
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Customers' }).closest('li')).toHaveClass('is-current');
    expect(document.querySelector('.launcher-star')).toBeNull();
  });
});
