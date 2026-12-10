// M03-05: the period "Draft a plan with AI" suggests, shown on its page before drafting.
import { describe, expect, it } from 'vitest';
import { draftPeriod } from './plan-rules.js';

describe('draftPeriod', () => {
  it('suggests the next fiscal quarter (April fiscal year: Q3 is October–December)', () => {
    expect(draftPeriod('quarter', '2026-08-15', 4)).toEqual({ startsOn: '2026-10-01', endsOn: '2026-12-31' });
    // The last quarter of a fiscal year: the next one starts the next fiscal year.
    expect(draftPeriod('quarter', '2027-02-10', 4)).toEqual({ startsOn: '2027-04-01', endsOn: '2027-06-30' });
  });

  it('suggests the fiscal year the next quarter starts in', () => {
    expect(draftPeriod('year', '2026-08-15', 4)).toEqual({ startsOn: '2026-04-01', endsOn: '2027-03-31' });
    expect(draftPeriod('year', '2027-02-10', 4)).toEqual({ startsOn: '2027-04-01', endsOn: '2028-03-31' });
    expect(draftPeriod('year', '2026-12-10', 1)).toEqual({ startsOn: '2027-01-01', endsOn: '2027-12-31' });
  });
});
