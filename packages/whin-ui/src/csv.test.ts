// M03 system test (CW8): the DataGrid CSV export uses one rule against formulas.
import { describe, expect, it } from 'vitest';
import { csvCell, neutraliseCell } from './csv';

describe('CSV cells are never read as formulas', () => {
  it.each([
    ['=HYPERLINK("http://evil.test","Click")', `'=HYPERLINK("http://evil.test","Click")`],
    ['+91 call', "'+91 call"],
    ['-5+3', "'-5+3"],
    ['@SUM(A1:A2)', "'@SUM(A1:A2)"],
    ['\tx', "'\tx"],
    ['\rcmd', "'\rcmd"],
  ])('neutralises %j', (raw, safe) => {
    expect(neutraliseCell(raw)).toBe(safe);
  });

  it('plain text and plain numbers (also negative) stay; quoting only when needed', () => {
    expect(neutraliseCell('-1500.50')).toBe('-1500.50');
    expect(neutraliseCell(12)).toBe('12');
    expect(csvCell('Al Noor, "Dubai"')).toBe('"Al Noor, ""Dubai"""');
    expect(csvCell('=1+1', true)).toBe(`"'=1+1"`);
  });
});
