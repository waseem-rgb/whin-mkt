// M29-07: the policy engine's pure rules — the strictest answer wins.
import { describe, expect, it } from 'vitest';
import { actionTypeOf, allowedDecisions, decide, defaultPolicy, type PolicyFacts } from './action-policy.js';

const base = (over: Partial<PolicyFacts> = {}): PolicyFacts => ({
  actionType: 'draft',
  policy: defaultPolicy('draft'),
  stopped: false,
  autonomy: 'limits',
  usage: {},
  limits: [{ maxAudience: null, maxSpend: null, currency: 'INR' }],
  ...over,
});

describe('M29-07 policy rules', () => {
  it('defaults are conservative: reads, drafts, segments and memory act; customer-facing, money and data changes ask; deletes never', () => {
    expect(defaultPolicy('read').decision).toBe('auto');
    expect(defaultPolicy('draft').decision).toBe('auto');
    expect(defaultPolicy('send').decision).toBe('ask');
    expect(defaultPolicy('spend').decision).toBe('ask');
    expect(defaultPolicy('budget_change').decision).toBe('ask');
    expect(defaultPolicy('pause').decision).toBe('ask');
    expect(defaultPolicy('data_change').decision).toBe('ask');
    expect(defaultPolicy('delete').decision).toBe('never');
    expect(allowedDecisions('read')).toEqual(['auto', 'never']);
  });

  it('a tool without an action type gets one from its kind and limits', () => {
    expect(actionTypeOf({ kind: 'read' })).toBe('read');
    expect(actionTypeOf({ kind: 'write', limits: { sends: 10 } })).toBe('send');
    expect(actionTypeOf({ kind: 'write', limits: { spend: '5' } })).toBe('spend');
    expect(actionTypeOf({ kind: 'write' })).toBe('data_change');
    expect(actionTypeOf({ kind: 'write', actionType: 'draft' })).toBe('draft');
  });

  it('the kill switch and "never" refuse; suggest-only suggests; auto acts', () => {
    expect(decide(base({ stopped: true }))).toMatchObject({ decision: 'never', reasons: ['agents_stopped'] });
    expect(decide(base({ policy: { actionType: 'draft', decision: 'never', autoSpendMax: null } }))).toMatchObject({ decision: 'never', reasons: ['policy_never'] });
    expect(decide(base({ autonomy: 'suggest' }))).toMatchObject({ decision: 'suggest' });
    expect(decide(base())).toMatchObject({ decision: 'auto', reasons: ['policy_auto'] });
    // Reads are never stopped by autonomy.
    expect(decide(base({ actionType: 'read', policy: defaultPolicy('read'), autonomy: 'suggest' }))).toMatchObject({ decision: 'auto' });
  });

  it('asks for every stricter rule and keeps all the reasons', () => {
    const spend = { actionType: 'spend' as const, decision: 'auto' as const, autoSpendMax: '1000.00' };
    expect(decide(base({ actionType: 'spend', policy: spend, usage: { spend: '999.00' } })).decision).toBe('auto');
    expect(decide(base({ actionType: 'spend', policy: spend, usage: { spend: '1000.01' } }))).toMatchObject({ decision: 'ask', reasons: ['policy_spend_over'] });
    const limited = [{ maxAudience: 5000, maxSpend: '10000', currency: 'INR' }, { maxAudience: 0, maxSpend: '0', currency: 'INR' }];
    expect(decide(base({ actionType: 'spend', policy: spend, usage: { spend: '1.00', sends: 3 }, limits: limited }))).toMatchObject({ decision: 'ask', reasons: ['approval_limit_spend', 'approval_limit_audience'] });
    expect(decide(base({ actionType: 'send', policy: defaultPolicy('send'), autonomy: 'approve' }))).toMatchObject({ decision: 'ask', reasons: ['policy_ask', 'autonomy_approve'] });
    expect(decide(base({ assistantMustAsk: true }))).toMatchObject({ decision: 'ask', reasons: ['assistant_sends_or_spends'] });
  });
});
