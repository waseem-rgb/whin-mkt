// A picker's drop-down list is drawn on the page's body, fixed to the window, so a card or table
// that clips its content (overflow: hidden / auto) can never cut it off.
import { fireEvent, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { placeFloatingList } from './floating-list';
import { TypeaheadField } from './sales-docs';

const OPTIONS = [
  { id: 'a', label: 'Cash on Hand', detail: '1110' },
  { id: 'b', label: 'Petty Cash', detail: '1115' },
];

function field(onPick = vi.fn()) {
  return (
    <div className="card" data-testid="card" style={{ overflow: 'hidden' }}>
      <TypeaheadField
        label="Account"
        labelHidden
        value=""
        options={OPTIONS}
        onQuery={() => undefined}
        onPick={onPick}
        emptyText="None"
        busyText="Searching"
      />
    </div>
  );
}

function fakeAnchor(rect: Partial<DOMRect>, direction = 'ltr') {
  const element = document.createElement('div');
  element.style.direction = direction;
  document.body.appendChild(element);
  const full = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, ...rect };
  element.getBoundingClientRect = () => full as DOMRect;
  return element;
}

afterEach(() => vi.restoreAllMocks());

describe('FloatingList in a type-ahead', () => {
  it('is drawn outside the clipping card, on the body', () => {
    renderUi(field());
    fireEvent.focus(screen.getByRole('combobox', { name: 'Account' }));
    const list = screen.getByRole('listbox', { name: 'Account' });
    expect(screen.getByTestId('card').contains(list)).toBe(false);
    expect(list.parentElement).toBe(document.body);
    expect(list.style.position === 'fixed' || list.classList.contains('floating-list')).toBe(true);
  });

  it('keeps the keyboard working: arrows move, aria points at the option, Enter picks, Escape closes', () => {
    const onPick = vi.fn();
    renderUi(field(onPick));
    const input = screen.getByRole('combobox', { name: 'Account' });
    fireEvent.focus(input);
    const list = screen.getByRole('listbox', { name: 'Account' });
    expect(input).toHaveAttribute('aria-controls', list.id);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const second = screen.getByRole('option', { name: /Petty Cash/ });
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', second.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(OPTIONS[1]);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('picks with the mouse and closes when the field loses focus', () => {
    const onPick = vi.fn();
    renderUi(field(onPick));
    const input = screen.getByRole('combobox', { name: 'Account' });
    fireEvent.focus(input);
    fireEvent.mouseDown(screen.getByRole('option', { name: /Cash on Hand/ }));
    expect(onPick).toHaveBeenCalledWith(OPTIONS[0]);
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('follows its field when the page is resized or scrolled', () => {
    renderUi(field());
    const input = screen.getByRole('combobox', { name: 'Account' });
    const box = input.parentElement as HTMLElement;
    let top = 100;
    box.getBoundingClientRect = () =>
      ({ top, bottom: top + 44, left: 20, right: 220, width: 200, height: 44 }) as DOMRect;
    fireEvent.focus(input);
    const list = screen.getByRole('listbox', { name: 'Account' });
    expect(list.style.top).toBe('148px');
    top = 300;
    fireEvent.scroll(window);
    expect(list.style.top).toBe('348px');
    expect(list.style.width).toBe('200px');
  });

  it('has no axe violations while open', async () => {
    const { container } = renderUi(field());
    fireEvent.focus(screen.getByRole('combobox', { name: 'Account' }));
    const result = await axe.run(document.body, { runOnly: ['wcag2a', 'wcag2aa', 'wcag22aa'] });
    expect(result.violations, JSON.stringify(result.violations)).toEqual([]);
    expect(container).toBeTruthy();
  });
});

describe('placeFloatingList', () => {
  it('opens below the field when the window has room', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const place = placeFloatingList(
      fakeAnchor({ top: 100, bottom: 144, left: 30, right: 230, width: 200 }),
      200,
    );
    expect(place).toMatchObject({ top: 148, bottom: 'auto', left: 30, right: 'auto', width: 200 });
  });

  it('flips above the field when there is no room below (the last line of a form)', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const place = placeFloatingList(
      fakeAnchor({ top: 700, bottom: 744, left: 30, right: 230, width: 200 }),
      280,
    );
    expect(place.top).toBe('auto');
    expect(place.bottom).toBe(800 - 700 + 4);
    expect(place.maxHeight).toBeLessThanOrEqual(280);
  });

  it('stays below, shrunk to fit, when there is even less room above', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(300);
    const place = placeFloatingList(
      fakeAnchor({ top: 60, bottom: 104, left: 30, right: 230, width: 200 }),
      280,
    );
    expect(place.top).toBe(108);
    expect(place.maxHeight).toBeLessThan(280);
  });

  it('lines up with the field right edge in right-to-left', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const width = document.documentElement.clientWidth;
    const place = placeFloatingList(
      fakeAnchor({ top: 100, bottom: 144, left: 30, right: 230, width: 200 }, 'rtl'),
      200,
    );
    expect(place.left).toBe('auto');
    expect(place.right).toBe(width - 230);
  });
});
