// M29-07: the policy engine, the pure part (WD-420). Every registered tool has an action type; per
// company a policy per action type says what agents may do with it: act on their own ("auto"), ask
// a person first ("ask") or never ("never"), with an optional spend line (at or under it auto, above
// it ask). The policy is checked in code on every agent tool call, on top of the agent's on/off,
// autonomy and daily caps, the person's permissions and the AI agent role, and the approval limits
// of the person and of the AI agent role. The strictest answer wins and its reasons are kept.
import { compareAmounts } from '../identity/decimal-amount.js';
import type { ApprovalLimit } from '../identity/approval-limits.service.js';
import type { Autonomy } from './agents.js';

export const ACTION_TYPES = ['read', 'draft', 'segment', 'memory', 'content_change', 'schedule', 'send', 'spend', 'budget_change', 'pause', 'data_change', 'delete'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export const isActionType = (value: unknown): value is ActionType => typeof value === 'string' && (ACTION_TYPES as readonly string[]).includes(value);

export const POLICY_DECISIONS = ['auto', 'ask', 'never'] as const;
export type PolicyDecision = (typeof POLICY_DECISIONS)[number];

export type Policy = { actionType: ActionType; decision: PolicyDecision; autoSpendMax: string | null };

/**
 * The conservative defaults: looking things up, drafts (never sent, scheduled or published),
 * segments (consent filter always on) and memory learnings act on their own; anything that reaches
 * customers, spends money, changes live work or company data asks; deleting is never done by agents.
 */
export const DEFAULT_DECISIONS: Record<ActionType, PolicyDecision> = {
  read: 'auto',
  draft: 'auto',
  segment: 'auto',
  memory: 'auto',
  content_change: 'ask',
  schedule: 'ask',
  send: 'ask',
  spend: 'ask',
  budget_change: 'ask',
  pause: 'ask',
  data_change: 'ask',
  delete: 'never',
};

/** "ask" makes no sense for looking things up (nothing to approve): reads are auto or never. */
export const allowedDecisions = (type: ActionType): readonly PolicyDecision[] => (type === 'read' ? ['auto', 'never'] : POLICY_DECISIONS);

/** Action types where a spend line means something (the tool can spend). */
export const SPEND_TYPES: readonly ActionType[] = ['spend', 'budget_change'];

export function defaultPolicy(type: ActionType): Policy {
  return { actionType: type, decision: DEFAULT_DECISIONS[type], autoSpendMax: null };
}

/** The action type of a tool that names none: reads read; writes by what they may use. */
export function actionTypeOf(tool: { kind: 'read' | 'write'; actionType?: ActionType; limits?: { sends?: number; spend?: string } }): ActionType {
  if (tool.actionType) return tool.actionType;
  if (tool.kind === 'read') return 'read';
  if (tool.limits?.sends !== undefined) return 'send';
  if (tool.limits?.spend !== undefined) return 'spend';
  return 'data_change';
}

export type PolicyReason =
  | 'agents_stopped'
  | 'policy_never'
  | 'autonomy_suggest'
  | 'policy_ask'
  | 'policy_spend_over'
  | 'approval_limit_spend'
  | 'approval_limit_audience'
  | 'autonomy_approve'
  | 'assistant_sends_or_spends'
  | 'policy_auto';

/** What the engine answers for one call: run now, ask a person, only suggest, or refuse. */
export type PolicyAnswer = { decision: 'auto' | 'ask' | 'suggest' | 'never'; reasons: PolicyReason[]; actionType: ActionType };

export type PolicyFacts = {
  actionType: ActionType;
  policy: Policy;
  /** The company's kill switch for every agent action. */
  stopped: boolean;
  autonomy: Autonomy;
  /** What the call would send and spend (spend: a decimal string in the company currency). */
  usage: { sends?: number; spend?: string };
  /** The approval limits of the person the agent works for and of the AI agent role. */
  limits: ApprovalLimit[];
  /** M17-04: an outside assistant never sends or spends on its own. */
  assistantMustAsk?: boolean;
};

/** The strictest answer of every rule (pure). */
export function decide(facts: PolicyFacts): PolicyAnswer {
  const { actionType } = facts;
  if (facts.stopped) return { decision: 'never', reasons: ['agents_stopped'], actionType };
  if (facts.policy.decision === 'never') return { decision: 'never', reasons: ['policy_never'], actionType };
  if (actionType === 'read') return { decision: 'auto', reasons: ['policy_auto'], actionType };
  if (facts.autonomy === 'suggest') return { decision: 'suggest', reasons: ['autonomy_suggest'], actionType };
  const reasons: PolicyReason[] = [];
  const spend = facts.usage.spend ?? '0';
  const sends = facts.usage.sends ?? 0;
  if (facts.policy.decision === 'ask') reasons.push('policy_ask');
  else if (facts.policy.autoSpendMax !== null && compareAmounts(spend, facts.policy.autoSpendMax) > 0) reasons.push('policy_spend_over');
  if (compareAmounts(spend, '0') > 0 && facts.limits.some((limit) => limit.maxSpend !== null && compareAmounts(spend, limit.maxSpend) > 0)) reasons.push('approval_limit_spend');
  if (sends > 0 && facts.limits.some((limit) => limit.maxAudience !== null && sends > limit.maxAudience)) reasons.push('approval_limit_audience');
  if (facts.autonomy === 'approve') reasons.push('autonomy_approve');
  if (facts.assistantMustAsk) reasons.push('assistant_sends_or_spends');
  return reasons.length ? { decision: 'ask', reasons, actionType } : { decision: 'auto', reasons: ['policy_auto'], actionType };
}
