// A strip of tabs that scrolls sideways when it does not fit (handbook §8: it scrolls instead of
// widening the page): the selected tab is scrolled into view, and the strip marks the sides with
// more tabs past its edge (data-more-start / data-more-end), which the styles fade.
import { useEffect, type RefObject } from 'react';

const EDGE = 24;

/** Marks which sides of the strip have more tabs hidden past the edge. */
export function markStripEdges(strip: HTMLElement) {
  const hidden = strip.scrollWidth - strip.clientWidth;
  // In right-to-left text scrollLeft counts down from 0, so its size is the distance from start.
  const fromStart = Math.abs(strip.scrollLeft);
  strip.toggleAttribute('data-more-start', hidden > 1 && fromStart > 1);
  strip.toggleAttribute('data-more-end', hidden > 1 && fromStart < hidden - 1);
}

/** Scrolls the strip (never the page) so the selected tab shows in full. */
export function showSelectedTab(strip: HTMLElement) {
  if (strip.scrollWidth <= strip.clientWidth) return;
  const selected = strip.querySelector<HTMLElement>(
    '[aria-selected="true"], [aria-current="page"]',
  );
  if (!selected) return;
  const box = strip.getBoundingClientRect();
  const tab = selected.getBoundingClientRect();
  if (tab.left < box.left) strip.scrollLeft += tab.left - box.left - EDGE;
  else if (tab.right > box.right) strip.scrollLeft += tab.right - box.right + EDGE;
}

/** Keeps a scrolling strip's selected tab in view and its edges marked. */
export function useScrollingStrip(
  ref: RefObject<HTMLElement | null>,
  selected: string | undefined,
) {
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const mark = () => markStripEdges(strip);
    mark();
    strip.addEventListener('scroll', mark, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(mark);
    resize?.observe(strip);
    return () => {
      strip.removeEventListener('scroll', mark);
      resize?.disconnect();
    };
  }, [ref]);

  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    showSelectedTab(strip);
    markStripEdges(strip);
  }, [ref, selected]);
}
