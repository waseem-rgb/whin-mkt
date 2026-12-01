// F1 (Module 3, FX-01): the exchange rate field lays out what the app gives it: the rate, where
// the suggested rate came from, a warning that never blocks, and "use the suggested rate".
import { fireEvent, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { ExchangeRateField } from './exchange-rate-field';

describe('ExchangeRateField', () => {
  it('shows the rate as text with where it came from, and passes on what is typed', () => {
    const onChange = vi.fn();
    renderUi(
      <ExchangeRateField
        label="Exchange rate (AED for 1 USD)"
        required
        value="3.673"
        source="Rate of 13 Nov, from the rate feed."
        onChange={onChange}
      />,
    );
    const box = screen.getByRole('textbox', { name: /Exchange rate/ });
    expect(box).toHaveValue('3.673');
    expect(box).toBeRequired();
    expect(box).toHaveAttribute('inputmode', 'decimal');
    expect(box).toHaveClass('num', 'ltr');
    expect(box).toHaveAccessibleDescription('Rate of 13 Nov, from the rate feed.');
    fireEvent.change(box, { target: { value: '3.68' } });
    expect(onChange).toHaveBeenCalledWith('3.68');
    // No button without a suggestion to go back to.
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('warns without blocking, and offers the suggested rate back', () => {
    const useSuggested = vi.fn();
    renderUi(
      <ExchangeRateField
        label="Exchange rate"
        value="4.00"
        source="Suggested: 3.673 (rate of 13 Nov)."
        warning="This rate is 8.90% away from the suggested rate."
        useSuggested={{ label: 'Use the rate of 13 Nov', onClick: useSuggested }}
        onChange={() => undefined}
      />,
    );
    const box = screen.getByRole('textbox');
    expect(box).not.toHaveAttribute('aria-invalid');
    expect(box).toHaveAccessibleDescription(
      'This rate is 8.90% away from the suggested rate. Suggested: 3.673 (rate of 13 Nov).',
    );
    expect(screen.getByRole('status')).toHaveTextContent('8.90% away');
    fireEvent.click(screen.getByRole('button', { name: 'Use the rate of 13 Nov' }));
    expect(useSuggested).toHaveBeenCalledOnce();
  });

  it('shows an error like every field, and no button when read-only', () => {
    renderUi(
      <ExchangeRateField
        label="Exchange rate"
        value=""
        readOnly
        error="Enter the exchange rate."
        useSuggested={{ label: 'Use the rate of 13 Nov', onClick: () => undefined }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the exchange rate.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('passes axe with a warning and the button', async () => {
    const { container } = renderUi(
      <ExchangeRateField
        label="Exchange rate"
        value="4.00"
        source="Rate of 13 Nov, from your rates."
        warning="VAT must be shown in AED at the Central Bank rate."
        useSuggested={{ label: 'Use the rate of 13 Nov', onClick: () => undefined }}
        onChange={() => undefined}
      />,
    );
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });
});
