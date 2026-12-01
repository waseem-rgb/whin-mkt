import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { ActionsMenu, orderMenuItems, type MenuItem } from './actions-menu';
import { TabPanel, Tabs, type TabItem } from './tabs';

const ITEMS: TabItem[] = [
  { id: 'overview', label: 'Overview', icon: 'document' },
  { id: 'payments', label: 'Payments', count: 3 },
  { id: 'activity', label: 'Activity' },
];

function Example(props: { variant?: 'strip' | 'rail' }) {
  const [selected, setSelected] = useState('overview');
  return (
    <>
      <Tabs
        id="invoice"
        label="Invoice"
        items={ITEMS}
        selected={selected}
        onSelect={setSelected}
        variant={props.variant}
      />
      {ITEMS.map((item) => (
        <TabPanel key={item.id} tabsId="invoice" id={item.id} selected={item.id === selected}>
          {item.label} panel
        </TabPanel>
      ))}
    </>
  );
}

describe('Tabs', () => {
  it('selects with a click and shows only that panel', () => {
    renderUi(<Example />);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /Payments/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Payments panel');
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(/Payments/);
  });

  it('moves with the arrow keys, Home and End, and keeps one tab in the Tab order', () => {
    renderUi(<Example />);
    const overview = screen.getByRole('tab', { name: 'Overview' });
    overview.focus();
    fireEvent.keyDown(overview, { key: 'ArrowRight' });
    const payments = screen.getByRole('tab', { name: /Payments/ });
    expect(payments).toHaveFocus();
    expect(payments).toHaveAttribute('aria-selected', 'true');
    expect(payments).toHaveAttribute('tabindex', '0');
    expect(overview).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(payments, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(overview).toHaveFocus();
    fireEvent.keyDown(overview, { key: 'Home' });
    expect(overview).toHaveFocus();
  });

  it('mirrors the arrow keys in Arabic', () => {
    renderUi(
      <div dir="rtl">
        <Example />
      </div>,
    );
    const overview = screen.getByRole('tab', { name: 'Overview' });
    overview.focus();
    fireEvent.keyDown(overview, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: /Payments/ })).toHaveFocus();
  });

  it('is a vertical rail for record profiles, moved with up and down', () => {
    const { container } = renderUi(<Example variant="rail" />);
    const list = screen.getByRole('tablist');
    expect(list).toHaveClass('tab-rail');
    expect(list).toHaveAttribute('aria-orientation', 'vertical');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Overview' }), { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: /Payments/ })).toHaveFocus();
    expect(container.querySelector('.badge')).toHaveTextContent('3');
  });
});

function menuItems(onEdit = vi.fn(), onVoid = vi.fn()): MenuItem[] {
  return [
    { id: 'void', label: 'Void invoice', icon: 'delete', danger: true, onSelect: onVoid },
    { id: 'edit', label: 'Edit', icon: 'edit', onSelect: onEdit },
    { id: 'print', label: 'Print', icon: 'print', group: 'output' },
  ];
}

describe('ActionsMenu', () => {
  it('puts danger items last, with separators between groups', () => {
    const ordered = orderMenuItems(menuItems()).map((entry) =>
      entry === 'separator' ? '—' : entry.id,
    );
    expect(ordered).toEqual(['edit', '—', 'print', '—', 'void']);
  });

  it('opens, focuses the first item, moves with the arrows and runs the chosen item', () => {
    const onEdit = vi.fn();
    renderUi(<ActionsMenu items={menuItems(onEdit)} />);
    const trigger = screen.getByRole('button', { name: 'Actions' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const edit = screen.getByRole('menuitem', { name: 'Edit' });
    expect(edit).toHaveFocus();
    fireEvent.keyDown(edit, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Print' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    const voidItem = screen.getByRole('menuitem', { name: 'Void invoice' });
    expect(voidItem).toHaveFocus();
    expect(voidItem).toHaveClass('danger');
    fireEvent.keyDown(voidItem, { key: 'ArrowDown' });
    expect(edit).toHaveFocus();
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('closes on Escape (focus back on the trigger) and on a click outside', () => {
    renderUi(
      <>
        <ActionsMenu items={menuItems()} iconOnly label="Actions for INV-DXB-00045" />
        <p>Outside</p>
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Actions for INV-DXB-00045' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.mouseDown(screen.getByText('Outside'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps the menu inside the window on both sides and above the phone tab bar', () => {
    const rect = (r: Partial<DOMRect>) => ({ width: 0, height: 0, ...r }) as DOMRect;
    const measure = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.getAttribute('role') === 'menu') {
          const cut = this.getAttribute('style')?.includes('max-height');
          return rect({
            left: -40,
            right: 200,
            width: 240,
            top: 500,
            bottom: cut ? 700 : 900,
            height: cut ? 200 : 400,
          });
        }
        if (this.classList.contains('tab-bar')) return rect({ height: 60 });
        return rect({ top: 460, bottom: 490 });
      });
    const tabBar = document.createElement('nav');
    tabBar.className = 'tab-bar';
    document.body.append(tabBar);
    Object.defineProperty(tabBar, 'offsetParent', { value: document.body });
    try {
      renderUi(<ActionsMenu items={menuItems()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      const menu = screen.getByRole('menu');
      // 768 high window: 768 - 60 (tab bar) - 8 (edge) - 500 (menu top) = 200 left for the menu.
      expect(menu).toHaveStyle({ maxHeight: '200px', overflowY: 'auto' });
      // Its start edge was 40 past the window's edge: slid back in by 40 + the 8 edge gap.
      expect(menu.style.transform).toBe('translateX(48px)');
    } finally {
      measure.mockRestore();
      tabBar.remove();
    }
  });

  // A list's sideways-scroll box cuts what hangs out of it: a row menu in a short list (or on
  // its last rows) was cut, and the box scrolled its row away to reach the focused item.
  it('in a list whose scroll box would cut it, the menu is pinned to the window; it closes when the page moves', () => {
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 900, right: 1100, height: bottom - top, width: 200 }) as DOMRect;
    const measure = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.classList.contains('grid-scroll')) return rect(300, 380);
        if (this.getAttribute('role') === 'menu') return rect(374, 474);
        return rect(340, 370);
      });
    try {
      renderUi(
        <div className="grid-scroll">
          <ActionsMenu items={menuItems()} iconOnly label="Actions for line 1" />
        </div>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Actions for line 1' }));
      const menu = screen.getByRole('menu');
      // Below its trigger, keeping the stylesheet's gap (374 − 370), at the same side.
      expect(menu).toHaveStyle({ position: 'fixed', top: '374px', left: '900px' });
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
      fireEvent.scroll(window);
      expect(screen.queryByRole('menu')).toBeNull();
    } finally {
      measure.mockRestore();
    }
  });

  it('a pinned menu closed by a page scroll gives focus back to its trigger, unless focus had left it', () => {
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 900, right: 1100, height: bottom - top, width: 200 }) as DOMRect;
    const measure = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this.classList.contains('grid-scroll')) return rect(300, 380);
        if (this.getAttribute('role') === 'menu') return rect(374, 474);
        return rect(340, 370);
      });
    try {
      renderUi(
        <>
          <div className="grid-scroll">
            <ActionsMenu items={menuItems()} iconOnly label="Actions for line 1" />
          </div>
          <button type="button">Elsewhere</button>
        </>,
      );
      const trigger = screen.getByRole('button', { name: 'Actions for line 1' });
      const focus = vi.spyOn(trigger, 'focus');
      fireEvent.click(trigger);
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
      fireEvent.scroll(window);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(trigger).toHaveFocus();
      // Without moving the page again to reach the trigger.
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');

      // Focus that had already left the menu is left where the person put it.
      fireEvent.click(trigger);
      const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
      elsewhere.focus();
      fireEvent.scroll(window);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(elsewhere).toHaveFocus();
    } finally {
      measure.mockRestore();
    }
  });

  it('a menu that fits inside its list stays where the stylesheet puts it', () => {
    renderUi(
      <div className="grid-scroll">
        <ActionsMenu items={menuItems()} iconOnly label="Actions for line 1" />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actions for line 1' }));
    expect(screen.getByRole('menu').getAttribute('style')).toBeNull();
  });

  it('shows a hint line under an item (why it is unavailable), as its description and tooltip', () => {
    renderUi(
      <ActionsMenu
        items={[
          { id: 'edit', label: 'Edit' },
          {
            id: 'delete',
            label: 'Delete',
            danger: true,
            disabled: true,
            hint: 'System account, can only be renamed',
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const remove = screen.getByRole('menuitem', { name: 'Delete' });
    expect(remove).toBeDisabled();
    expect(remove).toHaveClass('has-hint');
    expect(remove).toHaveAccessibleDescription('System account, can only be renamed');
    expect(remove).toHaveAttribute('title', 'System account, can only be renamed');
    expect(remove).toHaveTextContent('DeleteSystem account, can only be renamed');
    // Items without a hint stay as they were.
    expect(screen.getByRole('menuitem', { name: 'Edit' })).not.toHaveAttribute('aria-describedby');
  });

  it('opens upwards near the bottom of the window', () => {
    renderUi(<ActionsMenu items={menuItems()} />);
    const trigger = screen.getByRole('button', { name: 'Actions' });
    trigger.getBoundingClientRect = () => ({ top: 700, bottom: 740 }) as DOMRect;
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toHaveClass('up');
  });

  it('keeps a menu of switches open and ticks them', () => {
    const toggle = vi.fn();
    renderUi(
      <ActionsMenu
        label="Columns"
        items={[{ id: 'tax', label: 'Tax', checked: true, onSelect: toggle }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const item = screen.getByRole('menuitemcheckbox', { name: 'Tax' });
    expect(item).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(item);
    expect(toggle).toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});
