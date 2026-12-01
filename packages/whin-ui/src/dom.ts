// Small DOM helpers shared by the overlays, menus and tabs.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** The elements inside `root` that Tab reaches, in order. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.closest('[hidden]') && !element.closest('[inert]'),
  );
}

/** Whether the element sits in right-to-left text (Arabic): arrow keys then swap. */
export function isRtl(element: Element | null): boolean {
  const owner = element?.closest('[dir]');
  return owner?.getAttribute('dir') === 'rtl';
}

/**
 * Keeps Tab inside `root` (a dialog, sheet or drawer): from the last element back to the first,
 * and from the first back to the last with Shift.
 */
export function trapTab(event: KeyboardEvent | React.KeyboardEvent, root: HTMLElement) {
  if (event.key !== 'Tab') return;
  const items = focusableIn(root);
  if (items.length === 0) {
    event.preventDefault();
    root.focus();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = root.ownerDocument.activeElement;
  if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
