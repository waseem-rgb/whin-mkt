import { screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { renderUi } from '../../test/render';
import { BarChart, type ChartProps, LineChart } from './charts';

const PROPS: ChartProps = {
  label: 'Money in and out (AED)',
  categories: [
    { id: '2026-09', label: 'Sep' },
    { id: '2026-10', label: 'Oct' },
  ],
  series: [
    {
      id: 'in',
      label: 'Money in',
      tone: 'success',
      points: [
        { level: '50.00', valueText: '0.00' },
        { level: '100.00', valueText: '104,370.00' },
      ],
    },
    {
      id: 'out',
      label: 'Money out',
      tone: 'error',
      points: [
        { level: '50.00', valueText: '0.00' },
        { level: '86.00', valueText: '37,965.00' },
      ],
    },
  ],
  highText: '104,370.00',
  lowText: '0.00',
  tableLabel: 'Month',
};

describe('LineChart', () => {
  it('draws one line per series from decimal heights, names them and tabulates every value', async () => {
    const { container } = renderUi(<LineChart {...PROPS} />);
    const lines = container.querySelectorAll('polyline');
    expect(lines).toHaveLength(2);
    expect(lines[0]!.getAttribute('points')).toBe('0,50.00 100,0.00');
    expect(lines[1]!.getAttribute('points')).toBe('0,50.00 100,14.00');
    expect(screen.getByRole('table', { name: 'Money in and out (AED)' }).textContent).toContain(
      '37,965.00',
    );
    expect(screen.getAllByText('Money in').length).toBeGreaterThan(0);
    const result = await axe.run(container);
    expect(result.violations).toEqual([]);
  });
});

describe('BarChart', () => {
  it('draws grouped bars from the floor', () => {
    const { container } = renderUi(<BarChart {...PROPS} />);
    expect(container.querySelectorAll('rect.chart-bar')).toHaveLength(4);
  });
});
