import { fireEvent, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { renderUi } from '../../test/render';
import { BalanceChart, type BalancePoint } from './balance-chart';

const POINTS: BalancePoint[] = [
  { id: '2026-11-18', label: '18 Nov', level: '0.00', valueText: '-1,200.00' },
  { id: '2026-11-19', label: '19 Nov', level: '42.50', valueText: '4,370.00' },
  { id: '2026-11-20', label: '20 Nov', level: '100.00', valueText: '66,405.00' },
];

function chart(points = POINTS) {
  return (
    <BalanceChart
      label="Balance in the books, last 3 days (AED)"
      points={points}
      zeroLevel="15.32"
      highText="66,405.00"
      lowText="-1,200.00"
      tableLabels={{ day: 'Day', balance: 'Balance' }}
    />
  );
}

describe('BalanceChart', () => {
  it('draws the line from the decimal heights and says every day in a table', () => {
    const { container } = renderUi(chart());
    const line = container.querySelector('polyline')!;
    // Heights from the top, worked out on the text: 100 − 42.50 = 57.50.
    expect(line.getAttribute('points')).toBe('0,100.00 50,57.50 100,0.00');
    expect(container.querySelector('.balance-chart-zero')!.getAttribute('y1')).toBe('84.68');
    const table = screen.getByRole('table', { name: 'Balance in the books, last 3 days (AED)' });
    expect(table.textContent).toContain('19 Nov');
    expect(table.textContent).toContain('4,370.00');
    expect(
      screen.getByRole('img', { name: 'Balance in the books, last 3 days (AED)' }),
    ).toBeTruthy();
  });

  it('the arrow keys show one day at a time, End the last, Escape hides it', () => {
    renderUi(chart());
    const plot = screen.getByRole('img');
    fireEvent.keyDown(plot, { key: 'ArrowRight' });
    expect(plot.textContent).toContain('18 Nov');
    fireEvent.keyDown(plot, { key: 'End' });
    expect(plot.textContent).toContain('66,405.00');
    fireEvent.keyDown(plot, { key: 'Escape' });
    expect(plot.textContent).toBe('');
  });

  it('one day, or none, still renders', () => {
    const { container } = renderUi(chart([POINTS[0]!]));
    expect(container.querySelector('polyline')!.getAttribute('points')).toBe('50,100.00');
    const empty = renderUi(chart([]));
    expect(empty.container.querySelector('polyline')).toBeNull();
  });

  it('passes axe', async () => {
    const { container } = renderUi(chart());
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });
});
