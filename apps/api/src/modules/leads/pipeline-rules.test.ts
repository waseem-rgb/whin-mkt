// M08-05: the pipeline rules without a database — moves, owner rules (round robin, fallback), SLA
// hours and the automatic hand-off conditions.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../errors/api-error.js';
import { actionForColumn, applyAction, autoHandoffApplies, columnOf, type OwnerRule, pickOwner, readAutoHandoff, readOwnerRules, readSla, slaDue, slaHours, slaState } from './pipeline-rules.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const BRAND = '00000000-0000-4000-8000-0000000000b1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';

function code(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    return (error as ApiError).code;
  }
  return 'none';
}

describe('moves', () => {
  it('new → MQL → SQL (pending) → accepted → won', () => {
    let lead = { stage: 'new' as const, status: 'new', salesStatus: null };
    const mql = applyAction(lead, 'mark_mql', null);
    expect(columnOf(mql)).toBe('mql');
    const sql = applyAction(mql, 'hand_off', null);
    expect(sql).toMatchObject({ stage: 'sql', salesStatus: 'pending', status: 'qualified' });
    expect(columnOf(sql)).toBe('sql');
    const accepted = applyAction(sql, 'accept', null);
    expect(columnOf(accepted)).toBe('accepted');
    expect(columnOf(applyAction(accepted, 'won', null))).toBe('won');
    lead = { stage: 'new', status: 'new', salesStatus: null };
    expect(columnOf(applyAction(lead, 'hand_off', null))).toBe('sql');
  });

  it('reject and lost need a reason; closed leads do not move', () => {
    const sql = { stage: 'sql' as const, status: 'qualified', salesStatus: 'pending' as const };
    expect(code(() => applyAction(sql, 'reject', null))).toBe('validation_failed');
    expect(columnOf(applyAction(sql, 'reject', 'Budget too small'))).toBe('rejected');
    expect(code(() => applyAction({ stage: 'new', status: 'new', salesStatus: null }, 'lost', null))).toBe('validation_failed');
    expect(code(() => applyAction({ stage: 'sql', status: 'won', salesStatus: 'accepted' }, 'lost', 'x'))).toBe('lead_move_not_allowed');
    expect(code(() => applyAction({ stage: 'new', status: 'new', salesStatus: null }, 'accept', null))).toBe('lead_move_not_allowed');
    expect(code(() => applyAction({ stage: 'sql', status: 'qualified', salesStatus: 'pending' }, 'won', null))).toBe('lead_move_not_allowed');
  });

  it('board columns map to actions', () => {
    expect(actionForColumn('sql')).toBe('hand_off');
    expect(actionForColumn('new')).toBeNull();
  });
});

describe('owner rules', () => {
  const members = new Set([A, B, C]);
  const rules: OwnerRule[] = readOwnerRules(
    [
      { id: 'dubai', name: 'Dubai', match: { cities: ['Dubai'] }, assign: { kind: 'user', userId: C } },
      { id: 'lotus', name: 'Lotus', match: { brandIds: [BRAND], sources: ['form', 'webhook'] }, assign: { kind: 'round_robin', userIds: [A, B] } },
    ],
    members,
  );

  it('round robin among chosen members, in turn', () => {
    let counts: Record<string, number> = {};
    const picked: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const result = pickOwner(rules, null, { brandId: BRAND, country: 'IN', city: 'Pune', source: 'form' }, counts, members);
      picked.push(result.userId);
      counts = result.counts;
    }
    expect(picked).toEqual([A, B, A, B]);
  });

  it('first match wins (city before brand, case-insensitive); fallback when nothing matches; leavers skipped', () => {
    expect(pickOwner(rules, null, { brandId: BRAND, country: 'AE', city: ' dubai ', source: 'form' }, {}, members).userId).toBe(C);
    expect(pickOwner(rules, C, { brandId: OTHER, country: 'IN', city: null, source: 'csv' }, {}, members)).toMatchObject({ userId: C, ruleId: null });
    expect(pickOwner(rules, null, { brandId: OTHER, country: 'IN', city: null, source: 'csv' }, {}, members).userId).toBeNull();
    expect(pickOwner(rules, null, { brandId: BRAND, country: 'IN', city: null, source: 'form' }, { lotus: 0 }, new Set([B])).userId).toBe(B);
  });

  it('refuses people who are not members and unknown sources', () => {
    expect(code(() => readOwnerRules([{ id: 'x', match: {}, assign: { kind: 'user', userId: '00000000-0000-4000-8000-000000000999' } }], members))).toBe('validation_failed');
    expect(code(() => readOwnerRules([{ id: 'x', match: { sources: ['fax'] }, assign: { kind: 'user', userId: A } }], members))).toBe('validation_failed');
  });
});

describe('SLA', () => {
  const sla = readSla({ default: 24, stage: { sql: 8 }, source: { webhook: 1 } });
  it('source, then stage, then default', () => {
    expect(slaHours(sla, 'new', 'webhook')).toBe(1);
    expect(slaHours(sla, 'sql', 'form')).toBe(8);
    expect(slaHours(sla, 'new', 'form')).toBe(24);
    expect(slaDue(sla, 'new', 'webhook', new Date('2030-01-01T09:00:00Z')).toISOString()).toBe('2030-01-01T10:00:00.000Z');
  });
  it('timer states', () => {
    const now = new Date('2030-01-01T09:00:00Z');
    expect(slaState({ contactedAt: null, slaDueAt: new Date('2030-01-01T08:00:00Z'), open: true }, now)).toEqual({ state: 'breached', minutesLeft: -60 });
    expect(slaState({ contactedAt: null, slaDueAt: new Date('2030-01-01T09:30:00Z'), open: true }, now).state).toBe('due_soon');
    expect(slaState({ contactedAt: now, slaDueAt: now, open: true }, now).state).toBe('met');
    expect(slaState({ contactedAt: null, slaDueAt: now, open: false }, now).state).toBe('none');
  });
  it('refuses bad hours', () => {
    expect(code(() => readSla({ default: 0 }))).toBe('validation_failed');
    expect(code(() => readSla({ default: 4, source: { fax: 2 } }))).toBe('validation_failed');
  });
});

describe('automatic hand-off', () => {
  it('every condition must hold', () => {
    const rule = readAutoHandoff({ enabled: true, conditions: [{ field: 'source', values: ['form'] }, { field: 'consent_basis', values: ['consent'] }] });
    expect(autoHandoffApplies(rule, { source: 'form', brandId: BRAND, consentBasis: 'consent', country: 'IN' })).toBe(true);
    expect(autoHandoffApplies(rule, { source: 'csv', brandId: BRAND, consentBasis: 'consent', country: 'IN' })).toBe(false);
    expect(autoHandoffApplies({ enabled: false, conditions: [] }, { source: 'form', brandId: BRAND, consentBasis: 'consent', country: 'IN' })).toBe(false);
  });
});
