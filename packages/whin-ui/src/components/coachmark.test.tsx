// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Coachmark } from './coachmark';

afterEach(() => {
  cleanup();
  document.documentElement.dir = '';
});

function target() {
  const button = document.createElement('button');
  button.textContent = 'New invoice';
  document.body.append(button);
  button.scrollIntoView = vi.fn();
  return button;
}

describe('Coachmark', () => {
  it('shows nothing while the control is not on the page', () => {
    render(
      <Coachmark
        target={null}
        hint="Click here"
        label="Setup guide"
        dismissLabel="Got it"
        onDismiss={() => {}}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rings the control, says what to do, and puts the focus on Got it', () => {
    const el = target();
    const onDismiss = vi.fn();
    render(
      <Coachmark
        target={el}
        hint="Click here to start"
        label="Setup guide"
        dismissLabel="Got it"
        onDismiss={onDismiss}
      />,
    );
    const region = screen.getByRole('dialog', { name: 'Setup guide' });
    expect(region).toHaveTextContent('Click here to start');
    expect(region).toHaveAccessibleDescription('Click here to start');
    expect(document.querySelector('.coach-ring')).not.toBeNull();
    expect(el.scrollIntoView).toHaveBeenCalled();
    const gotIt = screen.getByRole('button', { name: 'Got it' });
    expect(gotIt).toHaveFocus();
    fireEvent.click(gotIt);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and never touches the control’s own attributes', () => {
    const el = target();
    el.setAttribute('aria-describedby', 'mine');
    const onDismiss = vi.fn();
    const { unmount } = render(
      <Coachmark
        target={el}
        hint="Hint"
        label="Setup guide"
        dismissLabel="Got it"
        onDismiss={onDismiss}
      />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalled();
    unmount();
    expect(el.getAttribute('aria-describedby')).toBe('mine');
  });
});
