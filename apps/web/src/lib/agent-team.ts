// M29 Agents 2: the agent platform's shapes as the API sends them.

export const ACTION_TYPES = ['read', 'draft', 'segment', 'memory', 'content_change', 'schedule', 'send', 'spend', 'budget_change', 'pause', 'data_change', 'delete'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export type PolicyDecision = 'auto' | 'ask' | 'never';

export type PolicyRow = {
  actionType: ActionType;
  decision: PolicyDecision;
  autoSpendMax: string | null;
  isDefault: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  allowed: PolicyDecision[];
  spendLine: boolean;
  tools: string[];
};

export type PoliciesView = { canEdit: boolean; currency: string; stopped: boolean; stoppedBy: string | null; stoppedAt: string | null; policies: PolicyRow[] };

export const DECISION_TONE: Record<PolicyDecision, 'success' | 'warning' | 'error'> = { auto: 'success', ask: 'warning', never: 'error' };
