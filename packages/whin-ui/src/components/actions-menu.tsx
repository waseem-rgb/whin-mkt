'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';
import { useUiLabels } from '../labels';

export type MenuItem = {
  id: string;
  label: string;
  icon?: IconName;
  onSelect?: () => void;
  /** A link instead of an action. */
  href?: string;
  /** Destructive: shown in --error, always last. */
  danger?: boolean;
  disabled?: boolean;
  /**
   * A short second line under the label, e.g. why an item is unavailable ("System account, can
   * only be renamed"). Also the item's tooltip and accessible description.
   */
  hint?: string;
  /** Items with the same group sit together, between separators. */
  group?: string;
  /** A switch (e.g. a column in the column chooser): ticks, and the menu stays open. */
  checked?: boolean;
};

/** Danger items last; a separator between groups (handbook §8). */
export function orderMenuItems(items: MenuItem[]): (MenuItem | 'separator')[] {
  const ordered = [...items.filter((item) => !item.danger), ...items.filter((item) => item.danger)];
  const result: (MenuItem | 'separator')[] = [];
  ordered.forEach((item, index) => {
    const previous = ordered[index - 1];
    if (previous && (previous.group !== item.group || previous.danger !== item.danger)) {
      result.push('separator');
    }
    result.push(item);
  });
  return result;
}

/**
 * Where a menu that its list's scroll box would cut goes instead: fixed to the window, at the
 * same side of its trigger, below it when the window has the room (or none above either), else
 * above. Null when the menu fits inside the box as it is.
 */
function pinnedPlace(
  box: Element,
  trigger: Element,
  menu: Element,
): { top: number; left: number } | null {
  const clip = box.getBoundingClientRect();
  const size = menu.getBoundingClientRect();
  if (size.bottom <= clip.bottom && size.top >= clip.top) return null;
  const at = trigger.getBoundingClientRect();
  // The gap the stylesheet leaves between the trigger and the menu, on whichever side it opened.
  const gap = Math.max(size.top >= at.bottom ? size.top - at.bottom : at.top - size.bottom, 0);
  const below = at.bottom + gap;
  const above = at.top - gap - size.height;
  const fitsBelow = below + size.height <= window.innerHeight;
  return { top: fitsBelow || above < 0 ? below : above, left: size.left };
}

/** A length token (e.g. --sp-2) in pixels; 8 when it can't be read. */
function tokenPixels(name: string): number {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) && value > 0 ? value : 8;
}

/**
 * Keeps an open menu inside the window: slid sideways (either reading direction) so neither edge
 * is cut, and no taller than the room between the window's top and the phone tab bar, with its
 * own scroll. Only the menu's own box moves; the trigger and the page stay where they are.
 */
function keepInWindow(menu: HTMLElement) {
  const edge = tokenPixels('--sp-2');
  const tabBar = document.querySelector<HTMLElement>('.tab-bar');
  const bar = tabBar && tabBar.offsetParent !== null ? tabBar.getBoundingClientRect().height : 0;
  const bottomLimit = window.innerHeight - bar - edge;
  const first = menu.getBoundingClientRect();
  const room = Math.max(bottomLimit - Math.max(first.top, edge), 0);
  if (first.height > room && room > 0) {
    menu.style.maxHeight = `${room}px`;
    menu.style.overflowY = 'auto';
  }
  const size = menu.getBoundingClientRect();
  let shift = 0;
  if (size.width === 0) return;
  if (size.left < edge) shift = edge - size.left;
  else if (size.right > window.innerWidth - edge) shift = window.innerWidth - edge - size.right;
  if (shift !== 0) menu.style.transform = `translateX(${shift}px)`;
}

/** Below this much room under the trigger, the menu opens upwards. */
const ROOM_NEEDED = 280;

/**
 * The overflow menu ("Actions" or ⋯): ↑ ↓ Home End move, Escape, Tab or a click outside close it,
 * focus returns to the trigger, and it opens upwards near the bottom of the window.
 */
export function ActionsMenu(props: {
  items: MenuItem[];
  /** The trigger's words (an "Actions" button) or, with `iconOnly`, its accessible name. */
  label?: string;
  icon?: IconName;
  iconOnly?: boolean;
  /** Opens from the start side instead of the end. */
  fromStart?: boolean;
  variant?: 'outline' | 'primary' | 'tertiary';
  size?: 'md' | 'sm';
  className?: string;
  /** Extra content at the top (e.g. a group label). */
  header?: ReactNode;
}) {
  const labels = useUiLabels();
  const [open, setOpen] = useState(false);
  const [upwards, setUpwards] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const label = props.label ?? labels.actions;
  const entries = orderMenuItems(props.items);

  useLayoutEffect(() => {
    if (!open) return;
    // In a list (its sideways-scroll box cuts what hangs out of it): a menu that doesn't fit
    // inside the box is pinned to the window instead, so a short list or its last rows still show
    // the whole menu, and the box never scrolls to reach the focused item.
    const box = trigger.current?.closest('.grid-scroll');
    const shown = menu.current;
    const place = box && shown ? pinnedPlace(box, trigger.current!, shown) : null;
    if (place && shown) {
      shown.style.position = 'fixed';
      shown.style.top = `${place.top}px`;
      shown.style.bottom = 'auto';
      shown.style.left = `${place.left}px`;
      shown.style.right = 'auto';
    }
    if (shown) keepInWindow(shown);
    shown
      ?.querySelector<HTMLElement>('.menu-item:not(:disabled)')
      ?.focus({ preventScroll: Boolean(box) });
    if (!place) return;
    // A pinned menu would stay behind when the page moves under it: it closes instead. Focus
    // that was in the menu goes back to its trigger (not lost to the page), without scrolling.
    const shut = () => {
      const heldFocus = Boolean(shown?.contains(document.activeElement));
      setOpen(false);
      if (heldFocus) trigger.current?.focus({ preventScroll: true });
    };
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    return () => {
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('resize', shut);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(event: MouseEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  function menuItems(): HTMLElement[] {
    return [...(menu.current?.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)') ?? [])];
  }

  function openMenu() {
    const rect = trigger.current?.getBoundingClientRect();
    setUpwards(
      rect ? window.innerHeight - rect.bottom < ROOM_NEEDED && rect.top > ROOM_NEEDED : false,
    );
    setOpen(true);
  }

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  function onTriggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu();
    }
  }

  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const items = menuItems();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const go = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    if (event.key === 'ArrowDown') go(index + 1);
    else if (event.key === 'ArrowUp') go(index - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(items.length - 1);
    else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') close(false);
  }

  function choose(item: MenuItem) {
    item.onSelect?.();
    if (item.checked === undefined) close();
  }

  const triggerClass = props.iconOnly
    ? cx('icon-button', 'plain', props.size === 'sm' && 'sm')
    : cx('btn', `btn-${props.variant ?? 'outline'}`, props.size === 'sm' && 'btn-sm');

  return (
    <div ref={anchor} className={cx('menu-anchor', props.className)}>
      <button
        ref={trigger}
        type="button"
        className={triggerClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={props.iconOnly ? label : undefined}
        title={props.iconOnly ? label : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onTriggerKey}
      >
        <Icon name={props.icon ?? 'more'} size={props.size === 'sm' ? 16 : 18} />
        {!props.iconOnly && label}
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={label}
          className={cx('actions-menu', upwards && 'up', props.fromStart && 'from-start')}
          onKeyDown={onMenuKey}
        >
          {props.header}
          {entries.map((entry, index) =>
            entry === 'separator' ? (
              <div key={`separator-${index}`} role="separator" />
            ) : (
              <MenuEntry key={entry.id} item={entry} onChoose={() => choose(entry)} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function MenuEntry({ item, onChoose }: { item: MenuItem; onChoose: () => void }) {
  const hintId = useId();
  const className = cx('menu-item', item.danger && 'danger', item.hint && 'has-hint');
  const content = (
    <>
      {item.icon && <Icon name={item.icon} />}
      {item.hint ? (
        <span className="menu-item-text">
          <span className="menu-item-label">{item.label}</span>
          {/* Its description (aria-describedby), not part of its name. */}
          <span id={hintId} className="menu-item-hint" aria-hidden="true">
            {item.hint}
          </span>
        </span>
      ) : (
        <span>{item.label}</span>
      )}
      {item.checked && <Icon name="check" className="menu-check" />}
    </>
  );
  const hinted = item.hint ? { title: item.hint, 'aria-describedby': hintId } : {};
  if (item.href && !item.disabled) {
    return (
      <a
        role="menuitem"
        tabIndex={-1}
        className={className}
        href={item.href}
        data-item={item.id}
        onClick={onChoose}
        {...hinted}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={item.checked}
      tabIndex={-1}
      className={className}
      disabled={item.disabled}
      data-item={item.id}
      onClick={onChoose}
      {...hinted}
    >
      {content}
    </button>
  );
}
