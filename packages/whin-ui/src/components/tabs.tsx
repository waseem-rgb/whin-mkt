'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../cx';
import { isRtl } from '../dom';
import { Icon, type IconName } from '../icons';
import { useScrollingStrip } from '../strip';

export type TabItem = { id: string; label: string; icon?: IconName; count?: number };

/**
 * Tabs (handbook §8): a horizontal strip, or the vertical rail of a record profile (it becomes a
 * strip on narrow screens). Arrow keys move and select (mirrored in Arabic), Home and End jump.
 */
export function Tabs(props: {
  /** Names the tabs and their panels: tab "<id>-tab-<item>", panel "<id>-panel-<item>". */
  id: string;
  label: string;
  items: TabItem[];
  selected: string;
  onSelect: (id: string) => void;
  variant?: 'strip' | 'rail';
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const rail = props.variant === 'rail';
  useScrollingStrip(list, props.selected);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const index = props.items.findIndex((item) => item.id === props.selected);
    const back = isRtl(list.current) ? 'ArrowRight' : 'ArrowLeft';
    const forward = isRtl(list.current) ? 'ArrowLeft' : 'ArrowRight';
    let next: number;
    if (event.key === forward || (rail && event.key === 'ArrowDown')) next = index + 1;
    else if (event.key === back || (rail && event.key === 'ArrowUp')) next = index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = props.items.length - 1;
    else return;
    event.preventDefault();
    const count = props.items.length;
    const target = props.items[(next + count) % count]!;
    props.onSelect(target.id);
    list.current?.ownerDocument.getElementById(tabId(props.id, target.id))?.focus();
  }

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={props.label}
      aria-orientation={rail ? 'vertical' : undefined}
      className={cx(rail ? 'tab-rail' : 'tabs', props.className)}
      onKeyDown={move}
    >
      {props.items.map((item) => {
        const selected = item.id === props.selected;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={tabId(props.id, item.id)}
            aria-controls={panelId(props.id, item.id)}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => props.onSelect(item.id)}
          >
            {item.icon && <Icon name={item.icon} />}
            {item.label}
            {item.count !== undefined && (
              <span className={cx('badge', 'num', !selected && 'badge-muted')}>{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function tabId(tabsId: string, item: string) {
  return `${tabsId}-tab-${item}`;
}

export function panelId(tabsId: string, item: string) {
  return `${tabsId}-panel-${item}`;
}

/** The content of one tab; only the selected one is shown. */
export function TabPanel(props: {
  tabsId: string;
  id: string;
  selected: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(props.tabsId, props.id)}
      aria-labelledby={tabId(props.tabsId, props.id)}
      hidden={!props.selected}
      tabIndex={0}
      className={props.className}
    >
      {props.selected && props.children}
    </div>
  );
}

/** A record profile's layout: the vertical tab rail beside its content (a strip when narrow). */
export function RailLayout(props: { rail: ReactNode; children: ReactNode }) {
  return (
    <div className="rail-layout">
      {props.rail}
      <div>{props.children}</div>
    </div>
  );
}
