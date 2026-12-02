// M06-05: chart levels without float sums, and the report filters' query string.
import { describe, expect, it } from 'vitest';
import { levelOf, reportQuery } from './email-reports';

describe('email report helpers', () => {
  it('levels are two-decimal text on one scale', () => {
    expect(levelOf(4, 4)).toBe('100.00');
    expect(levelOf(1, 3)).toBe('33.33');
    expect(levelOf(0, 0)).toBe('0.00');
  });
  it('the query leaves out empty filters and sends the machine-open switch as include', () => {
    expect(reportQuery({ brandId: '', campaignId: 'c1', mpp: true, from: null })).toBe('?campaignId=c1&mpp=include');
    expect(reportQuery({ mpp: false })).toBe('');
  });
});
