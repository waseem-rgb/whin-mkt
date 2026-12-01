'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './buttons';

type Box = { top: number; left: number; width: number; height: number };

/** Space kept between the highlighted control, its ring and the hint, in pixels. */
const GAP = 8;
const POPOVER_WIDTH = 288;

function boxOf(element: HTMLElement): Box {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

/**
 * A spotlight on one control (owner request, 23 Nov 2026): a pulsing brand ring around it, a
 * one-line hint and "Got it". The ring is drawn from tokens and stops pulsing when the person
 * prefers reduced motion. Keyboard and screen readers: the hint is a labelled region, the control
 * hint is a labelled, non-modal dialog described by its text, "Got it" has the focus and Escape
 * closes it.
 */
export function Coachmark(props: {
  /** The control to highlight; nothing is shown while it is null. */
  target: HTMLElement | null;
  /** One line: what to do with the control. */
  hint: ReactNode;
  /** Names the hint for screen readers, e.g. "Setup guide". */
  label: string;
  /** The button that closes it: "Got it". */
  dismissLabel: string;
  onDismiss: () => void;
}) {
  const { target, onDismiss } = props;
  const hintId = useId();
  const [box, setBox] = useState<Box | null>(null);
  const pop = useRef<HTMLDivElement>(null);

  // Bring the control into view once, then follow it while the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!target) return;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const follow = () => setBox(boxOf(target));
    follow();
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow);
    observer?.observe(target);
    observer?.observe(document.body);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      observer?.disconnect();
    };
  }, [target]);

  // The keyboard can close it (the control itself is never touched: the page owns its markup).
  useEffect(() => {
    if (!target) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [target, onDismiss]);

  const shown = Boolean(target && box);
  useEffect(() => {
    if (shown) pop.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [shown]);

  if (!target || !box || typeof document === 'undefined') return null;
  const rtl = document.documentElement.dir === 'rtl';
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(POPOVER_WIDTH, viewportWidth - 2 * GAP);
  const start = rtl ? box.left + box.width - width : box.left;
  const left = Math.max(GAP, Math.min(start, viewportWidth - width - GAP));
  // Below the control when there is room, else above it.
  const below = box.top + box.height + GAP + 120 < viewportHeight;
  const top = below ? box.top + box.height + GAP * 2 : undefined;
  const bottom = below ? undefined : viewportHeight - box.top + GAP * 2;

  return createPortal(
    <>
      <div
        className="coach-ring"
        aria-hidden="true"
        style={{
          top: box.top - GAP / 2,
          left: box.left - GAP / 2,
          width: box.width + GAP,
          height: box.height + GAP,
        }}
      />
      <div
        ref={pop}
        role="dialog"
        aria-modal="false"
        aria-label={props.label}
        aria-describedby={hintId}
        className="coach-pop"
        style={{ top, bottom, left, width }}
      >
        <p id={hintId} className="coach-hint">
          {props.hint}
        </p>
        <Button size="sm" variant="primary" onClick={onDismiss}>
          {props.dismissLabel}
        </Button>
      </div>
    </>,
    document.body,
  );
}
