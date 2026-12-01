// M03 system test (CW8): every CSV writer of the API uses one rule against formulas.
import { describe, expect, it } from 'vitest';
import { auditCsv } from '../modules/audit/audit-csv.js';
import type { AuditEntry } from '../modules/audit/audit.service.js';
import { writeCsv } from '../modules/contacts/spreadsheet.js';
import { csvCell, neutraliseCell } from './csv-cell.js';

const DANGEROUS: [string, string][] = [
  ['=HYPERLINK("http://evil.test","Click")', `'=HYPERLINK("http://evil.test","Click")`],
  ['+91 call', "'+91 call"],
  ['-5+3', "'-5+3"],
  ['@SUM(A1:A2)', "'@SUM(A1:A2)"],
  ['\tx', "'\tx"],
  ['\rcmd', "'\rcmd"],
];

describe('M03 system test (CW8): CSV cells are never read as formulas', () => {
  it.each(DANGEROUS)('neutralises %j', (raw, safe) => {
    expect(neutraliseCell(raw)).toBe(safe);
  });

  it('plain text and plain numbers (also negative) stay as they are; quoting only when needed', () => {
    expect(neutraliseCell('Mumbai Print House')).toBe('Mumbai Print House');
    expect(neutraliseCell('-1500.50')).toBe('-1500.50');
    expect(neutraliseCell('-12,500.00')).toBe('-12,500.00');
    expect(neutraliseCell(null)).toBe('');
    expect(csvCell('Al Noor, "Dubai"')).toBe('"Al Noor, ""Dubai"""');
    expect(csvCell('=1+1', true)).toBe(`"'=1+1"`);
  });

  it('the contact/privacy export (writeCsv) and the audit export use it', () => {
    const text = writeCsv([['Vendor', 'Amount'], ['=HYPERLINK("x")', '-250.00'], ['@SUM(1)', '-5+3']]).toString('utf8').slice(1);
    expect(text).toBe(`Vendor,Amount\r\n"'=HYPERLINK(""x"")",-250.00\r\n'@SUM(1),'-5+3\r\n`);
    const entry = { occurredAt: '2026-12-01T10:00:00.000Z', actor: { type: 'user', name: '=cmd|x', agentName: null }, action: 'update', record: { type: 'spend_entry', id: null, label: '+vendor' }, before: null, after: null, requestId: null, clientAddress: null } as unknown as AuditEntry;
    const audit = auditCsv([entry], 'en', 'Asia/Kolkata');
    expect(audit).toContain(`"'=cmd|x"`);
    expect(audit).toContain(`"'+vendor"`);
  });
});
