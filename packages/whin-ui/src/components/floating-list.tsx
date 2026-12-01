'use client';

import {
  type CSSProperties,
  type HTMLAttributes,
  type RefObject,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../cx';

/** The most a floating list grows before it scrolls (matches the pickers' stylesheet). */
const MAX_HEIGHT = 280;
/** Space kept between a list and its field, and between a list and the window's edge. */
const GAP = 4;
const EDGE = 8;

type Place = {
  top: number | 'auto';
  bottom: number | 'auto';
  left: number | 'auto';
  right: number | 'auto';
  width: number;
  maxHeight: number;
};

/**
 * Works out where the list goes: under its field when the window has the room, above it when
 * not (and there is more room there). Fixed to the window, so no card, table or scroll box
 * can cut it off. In right-to-left it lines up with the field's right edge.
 */
export function placeFloatingList(anchor: Element, listHeight: number): Place {
  const at = anchor.getBoundingClientRect();
  const windowHeight = window.innerHeight;
  const windowWidth = document.documentElement.clientWidth;
  const below = windowHeight - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const wanted = Math.min(listHeight, MAX_HEIGHT);
  const up = below < wanted && above > below;
  const room = up ? above : below;
  const rtl = getComputedStyle(anchor).direction === 'rtl';
  return {
    top: up ? 'auto' : at.bottom + GAP,
    bottom: up ? windowHeight - at.top + GAP : 'auto',
    left: rtl ? 'auto' : at.left,
    right: rtl ? windowWidth - at.right : 'auto',
    width: at.width,
    maxHeight: Math.max(Math.min(MAX_HEIGHT, room), 64),
  };
}

function samePlace(a: Place | null, b: Place) {
  return !!a && (Object.keys(b) as (keyof Place)[]).every((key) => a[key] === b[key]);
}

export type FloatingListProps = HTMLAttributes<HTMLUListElement> & {
  /** The field the list belongs under. */
  anchor: RefObject<HTMLElement | null>;
};

/**
 * The drop-down list of a picker or type-ahead. It is drawn in a portal on the page's body and
 * fixed to the window, so a card or table with `overflow: hidden` or a scroll box (lines grids,
 * side sheets) never clips it. It follows its field on scroll and resize, flips above the field
 * near the bottom of the window, and sits above side sheets and dialogs. Give it the same `id`
 * the field's `aria-controls` names; focus stays in the field.
 */
export const FloatingList = forwardRef<HTMLUListElement, FloatingListProps>(function FloatingList(
  { anchor, className, style, children, ...rest },
  forwarded,
) {
  const own = useRef<HTMLUListElement | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const update = useCallback(() => {
    const field = anchor.current;
    if (!field) return;
    const next = placeFloatingList(field, own.current?.scrollHeight ?? MAX_HEIGHT);
    setPlace((current) => (samePlace(current, next) ? current : next));
  }, [anchor]);

  // After every render: the options may have changed, and so the height the list needs.
  useLayoutEffect(update);

  useEffect(() => {
    window.addEventListener('resize', update);
    // Capture: scrolling any ancestor (the page, a table's scroll box, a sheet) moves the field.
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [update]);

  if (!mounted || typeof document === 'undefined') return null;
  const placed: CSSProperties = place ? { ...place } : { top: 0, left: 0, visibility: 'hidden' };
  // The field's direction carries over, so mixed Arabic and English options line up as it does.
  const dir = anchor.current ? getComputedStyle(anchor.current).direction : undefined;
  return createPortal(
    <ul
      {...rest}
      dir={dir}
      ref={(node) => {
        own.current = node;
        if (typeof forwarded === 'function') forwarded(node);
        else if (forwarded) forwarded.current = node;
      }}
      className={cx('floating-list', className)}
      style={{ ...style, ...placed }}
    >
      {children}
    </ul>,
    document.body,
  );
});
