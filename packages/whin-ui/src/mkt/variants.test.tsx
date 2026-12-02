// M04-05: the variants list — rates written, the winner marked in words, bars relative to the best.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VariantResults } from './variants';

describe('VariantResults (M04-05)', () => {
  it('writes each rate, marks the winner in words and draws bars against the best rate', () => {
    render(
      <VariantResults
        label="Results"
        winnerText="Winner"
        leaderText="Ahead"
        rows={[
          { id: 'a', letter: 'A', title: 'Up to 30% off', rate: 6.5, rateText: '6.5 % clicked', detail: '630 sent' },
          { id: 'b', letter: 'B', title: 'Free design visit', rate: 4.6, rateText: '4.6 % clicked', mark: 'winner' },
          { id: 'c', letter: 'C', title: 'Not sent yet', rate: null, rateText: 'No results yet' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Results' });
    expect(list.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByText('Winner')).toBeTruthy();
    expect(screen.getByText('6.5 % clicked')).toBeTruthy();
    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(2);
    expect(bars[0]!.getAttribute('aria-valuemax')).toBe('6.5');
    expect(bars[1]!.getAttribute('aria-valuetext')).toBe('4.6 % clicked');
  });
});
