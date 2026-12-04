// M00-05: the permission matrix in docs/permissions.md is the one in code, and the limit maths.
// After changing permissions.ts, regenerate the table: UPDATE_PERMISSIONS_DOC=1 pnpm --filter @whin-mkt/api exec vitest run permissions.test
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultLimit, needsApprovalWithin } from './approval-limits.service.js';
import { compareAmounts, isAmount, normaliseAmount } from './decimal-amount.js';
import { ALL_ROLE_KEYS, PERMISSIONS, ROLE_PERMISSIONS, roleHas } from './permissions.js';
import { renderPermissionMatrix } from './permissions.js';

const DOC = new URL('../../../../../docs/permissions.md', import.meta.url);
const START = '<!-- matrix:start (generated from apps/api/src/modules/identity/permissions.ts) -->';
const END = '<!-- matrix:end -->';

describe('permission matrix (M00-05)', () => {
  it('docs/permissions.md shows exactly the matrix in code', () => {
    const doc = readFileSync(DOC, 'utf8');
    const start = doc.indexOf(START);
    const end = doc.indexOf(END);
    expect(start, 'matrix markers in docs/permissions.md').toBeGreaterThan(-1);
    const expected = `${START}\n${renderPermissionMatrix()}\n${END}`;
    if (process.env.UPDATE_PERMISSIONS_DOC) writeFileSync(DOC, doc.slice(0, start) + expected + doc.slice(end + END.length));
    expect(doc.slice(start, end + END.length)).toBe(expected);
  });

  it('every permission is a stable "area:action" name, and every role names only known ones', () => {
    for (const permission of PERMISSIONS) expect(permission).toMatch(/^[a-z-]+:[a-z-]+$/);
    for (const role of ALL_ROLE_KEYS) for (const permission of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(permission);
  });

  it('the roles of REQUIREMENTS §2', () => {
    expect(ALL_ROLE_KEYS).toEqual(['owner', 'marketing_manager', 'marketer', 'viewer', 'agency', 'ai_agent']);
    // Owner: everything.
    expect(ROLE_PERMISSIONS.owner).toEqual(PERMISSIONS);
    // Only owners change roles, limits and agent autonomy.
    for (const permission of ['users:manage', 'limits:edit', 'agents:configure'] as const) {
      expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, permission))).toEqual(['owner']);
    }
    // The audit log: Owner and Marketing manager (M00-09).
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'audit:view'))).toEqual(['owner', 'marketing_manager']);
    // Agency cannot export contacts; neither can an agent.
    expect(roleHas('agency', 'contacts:export')).toBe(false);
    expect(roleHas('ai_agent', 'contacts:export')).toBe(false);
    // Viewer only reads.
    expect(ROLE_PERMISSIONS.viewer.every((permission) => permission.endsWith(':view'))).toBe(true);
    // Agents never approve, decide, configure, invite or export.
    expect(ROLE_PERMISSIONS.ai_agent.some((permission) => /approve|decide|configure|manage|invite|export|activate/.test(permission))).toBe(false);
     // M17: autopilot proposals are decided by Owners and Marketing managers; the kill switch and
    // retraining too; scores (profiling) are not for Viewers, Agency or the agents themselves.
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'autopilot:decide'))).toEqual(['owner', 'marketing_manager']);
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'autopilot:configure'))).toEqual(['owner', 'marketing_manager']);
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'autopilot:view'))).toEqual(['owner', 'marketing_manager', 'marketer', 'viewer']);
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'scores:view'))).toEqual(['owner', 'marketing_manager', 'marketer']);
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'scores:train'))).toEqual(['owner', 'marketing_manager']);
    // M17-04: assistant tokens for the people who work in the app (never Viewers or the agents
    // themselves); only Owners see and revoke everyone's.
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'assistants:use'))).toEqual(['owner', 'marketing_manager', 'marketer', 'agency']);
    expect(ALL_ROLE_KEYS.filter((role) => roleHas(role, 'assistants:manage'))).toEqual(['owner']);
  });
});

describe('approval limits maths (M00-05)', () => {
  it('amounts are compared exactly as decimals, never as floats', () => {
    expect(isAmount('10000')).toBe(true);
    expect(isAmount('10000.1234')).toBe(true);
    expect(isAmount('1e5')).toBe(false);
    expect(isAmount('-1')).toBe(false);
    expect(isAmount('1.12345')).toBe(false);
    expect(compareAmounts('0.3', '0.1')).toBe(1);
    expect(compareAmounts('10000.0001', '10000')).toBe(1);
    expect(compareAmounts('99999999999999.9999', '99999999999999.9998')).toBe(1);
    expect(compareAmounts('5.10', '5.1')).toBe(0);
    expect(normaliseAmount('1500.0000')).toBe('1500');
    expect(normaliseAmount('1500.5000')).toBe('1500.5');
  });

  it('defaults per role: Owner none; Viewer, Agency and agents 0; spend sized to the currency', () => {
    expect(defaultLimit('owner', 'INR')).toEqual({ maxAudience: null, maxSpend: null, currency: 'INR' });
    expect(defaultLimit('marketing_manager', 'INR')).toEqual({ maxAudience: 50000, maxSpend: '100000', currency: 'INR' });
    expect(defaultLimit('marketer', 'AED')).toEqual({ maxAudience: 5000, maxSpend: '500', currency: 'AED' });
    for (const role of ['viewer', 'agency', 'ai_agent'] as const) expect(defaultLimit(role, 'INR')).toMatchObject({ maxAudience: 0, maxSpend: '0' });
  });

  it('needs approval above either limit, not at it', () => {
    const limit = { maxAudience: 5000, maxSpend: '10000', currency: 'INR' };
    expect(needsApprovalWithin(limit, { audienceSize: 5000, spend: '10000.00' })).toEqual({ needed: false, reasons: [], limit });
    expect(needsApprovalWithin(limit, { audienceSize: 5001 }).reasons).toEqual(['audience_over_limit']);
    expect(needsApprovalWithin(limit, { spend: '10000.01' }).reasons).toEqual(['spend_over_limit']);
    expect(needsApprovalWithin({ maxAudience: null, maxSpend: null, currency: 'INR' }, { audienceSize: 10 ** 9, spend: '99999999' }).needed).toBe(false);
    expect(needsApprovalWithin({ maxAudience: 0, maxSpend: '0', currency: 'INR' }, { audienceSize: 1 }).needed).toBe(true);
  });

  it('bad input is the caller’s mistake (400 validation_failed), and amounts are never converted', () => {
    const limit = { maxAudience: 5000, maxSpend: '10000', currency: 'INR' };
    const problem = (check: Parameters<typeof needsApprovalWithin>[1]) => {
      try {
        needsApprovalWithin(limit, check);
      } catch (error) {
        return error;
      }
      return null;
    };
    expect(problem({ spend: 12.5 as unknown as string, audienceSize: -1 })).toMatchObject({
      status: 400,
      code: 'validation_failed',
      fields: [
        { field: 'audienceSize', code: 'field_invalid' },
        { field: 'spend', code: 'field_invalid' },
      ],
    });
    expect(problem({ audienceSize: 1.5 })).toMatchObject({ status: 400 });
    expect(problem({ spend: '100', currency: 'AED' })).toMatchObject({ status: 400, fields: [{ field: 'currency', code: 'currency_mismatch' }] });
    expect(needsApprovalWithin(limit, { spend: '100', currency: 'INR' }).needed).toBe(false);
  });
});
