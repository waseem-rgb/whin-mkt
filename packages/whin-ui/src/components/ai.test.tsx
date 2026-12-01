import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confidenceLevel, confidencePercent, FieldConfidence, SuggestionChip } from './ai';

const labels = {
  accept: 'Accept',
  change: 'Change',
  dismiss: 'Dismiss',
  undo: 'Undo',
  accepted: 'Accepted',
  level: { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' },
  reasons: 'Why',
};

describe('confidence (AIR-02)', () => {
  it('is high from 0.90, medium from 0.70, otherwise low', () => {
    expect(confidenceLevel('0.90')).toBe('high');
    expect(confidenceLevel('0.8999')).toBe('medium');
    expect(confidenceLevel('0.70')).toBe('medium');
    expect(confidenceLevel('0.6999')).toBe('low');
    expect(confidenceLevel('nonsense')).toBe('low');
    expect(confidencePercent('0.92')).toBe('92%');
  });
});

describe('SuggestionChip', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the value, the confidence in words, the reasons and the three choices', () => {
    const calls: string[] = [];
    render(
      <SuggestionChip
        title="Suggested Arabic name"
        confidence="0.80"
        reasons={['Translated from the English name.']}
        labels={labels}
        onAccept={() => calls.push('accept')}
        onChange={() => calls.push('change')}
        onDismiss={() => calls.push('dismiss')}
      >
        كرسي مكتب
      </SuggestionChip>,
    );
    expect(screen.getByText('كرسي مكتب')).toBeTruthy();
    expect(screen.getByText(/Medium confidence/)).toBeTruthy();
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('Translated from the English name.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(calls).toEqual(['accept', 'change', 'dismiss']);
  });

  it('offers Undo for 30 seconds after Accept, then takes it away', () => {
    const onUndo = vi.fn();
    render(
      <SuggestionChip
        title="Suggested"
        confidence="0.95"
        reasons={[]}
        labels={labels}
        state="accepted"
        onAccept={() => {}}
        onDismiss={() => {}}
        onUndo={onUndo}
      >
        x
      </SuggestionChip>,
    );
    expect(screen.getByText('Accepted')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

describe('FieldConfidence', () => {
  it('marks a field the AI was not sure of, and leaves a sure one alone', () => {
    const { container, rerender } = render(
      <FieldConfidence confidence="0.6" note="Please check this">
        <input aria-label="Name" />
      </FieldConfidence>,
    );
    expect(screen.getByText('Please check this')).toBeTruthy();
    expect(container.querySelector('.ai-field-low')).not.toBeNull();
    rerender(
      <FieldConfidence confidence="0.95" note="Please check this">
        <input aria-label="Name" />
      </FieldConfidence>,
    );
    expect(screen.queryByText('Please check this')).toBeNull();
  });
});
