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

// M29-08: the tool catalogue and loop runs.
export type ToolInfo = {
  name: string;
  description: string;
  kind: 'read' | 'write';
  actionType: ActionType;
  permission: string;
  agents: { key: string; name: string }[];
  limits: { sends?: number; spend?: string } | null;
  inputSchema: unknown;
  outputSchema: unknown;
  undoable: boolean;
  preview: boolean;
};

export type RunCounts = { done: number; waiting: number; simulated: number; suggested: number; refused: number; wouldRun: number; wouldAsk: number; sends: number; spend: string };

export type LoopStep = {
  seq: number;
  phase: 'plan' | 'execute' | 'review' | null;
  kind: 'model' | 'tool';
  tool: string | null;
  toolKind: 'read' | 'write' | null;
  actionType: string | null;
  summary: string | null;
  reason: string | null;
  input: unknown;
  output: unknown;
  outcome: string;
  outcomeCode: string | null;
  policy: { decision: string; reasons: string[]; actionType: string } | null;
  inboxRequestId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  undoable: boolean;
  undoneAt: string | null;
  undoneBy: string | null;
  cost: string;
};

export type LoopRun = {
  id: string;
  agent: string;
  agentName: string;
  simulation: boolean;
  status: 'running' | 'done' | 'failed' | 'stopped';
  outcomeCode: string | null;
  goal: string;
  trigger: string;
  params: Record<string, unknown> | null;
  plan: { source: 'model' | 'rules'; summary: string; steps: { key: string; title: string; tool: string; why: string }[] } | null;
  review: { verdict: 'ok' | 'attention' | 'nothing'; summary: string; counts: RunCounts } | null;
  answer: { summary?: string } | null;
  onBehalfOf: string;
  startedAt: string;
  finishedAt: string | null;
  realRunId: string | null;
  fromSimulation: string | null;
  canRunForReal: boolean;
  steps: LoopStep[];
};

export const OUTCOME_TONE: Record<string, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  ok: 'success',
  fallback: 'neutral',
  executed: 'success',
  approved: 'success',
  approval_requested: 'warning',
  suggested: 'info',
  dry_run: 'info',
  refused: 'error',
  rejected: 'error',
  running: 'neutral',
};
export const VERDICT_TONE: Record<string, 'success' | 'warning' | 'neutral'> = { ok: 'success', attention: 'warning', nothing: 'neutral' };

// M29-09: the agents that can run, with their forms.
export type LoopField = { key: string; kind: 'text' | 'number' | 'select' | 'date'; options?: string[]; default?: string; required?: boolean };
export type LoopSchedule = { enabled: boolean; everyHours: number; runAs: string | null; lastRunAt: string | null; lastError: string | null };
export type LoopAgent = { agent: string; name: string; fields: LoopField[]; max: number; enabled: boolean | null; autonomy: string | null; schedule?: LoopSchedule | null };
export const SCHEDULE_HOURS = [6, 12, 24, 48, 168] as const;

// M29-10: the agents' memory and what a run is given.
export const MEMORY_KINDS = ['brand', 'goal', 'learning'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryItem = { id: string; kind: MemoryKind; brandId: string | null; brandName: string | null; text: string; source: 'person' | 'agent'; agent: string | null; createdBy: string; createdAt: string; updatedBy: string | null; updatedAt: string };
export type MemoryView = { items: MemoryItem[]; max: number; canEdit: boolean; canErase: boolean };
export type ContextPreview = { blocks: { label: string; text: string }[]; used: { memories: string[]; voice: boolean; goals: number; examples: string[] } };
export const MEMORY_TONE: Record<MemoryKind, 'info' | 'success' | 'neutral'> = { brand: 'info', goal: 'success', learning: 'neutral' };

/** M29-01: where a draft an agent made can be opened. */
const LINKS: Record<string, (id: string) => string> = {
  'segments.create': (id) => `/audience/segments/${id}`,
  'campaigns.draft': (id) => `/campaigns/${id}`,
  'content.draftMessage': (id) => `/content/templates/${id}`,
  'journeys.draftFromStarter': (id) => `/journeys/${id}`,
};
export function draftLink(step: LoopStep): string | null {
  // M29-05: a hygiene proposal opens the existing review (Duplicates, the list of people to ask again).
  const review = (step.output as { review?: unknown } | null)?.review;
  if (step.tool?.startsWith('hygiene.') && typeof review === 'string' && review.startsWith('/audience/') && !step.undoneAt && ['executed', 'approved'].includes(step.outcome)) return review;
  const id = (step.output as { id?: unknown } | null)?.id;
  if (!step.tool || !LINKS[step.tool] || typeof id !== 'string' || step.undoneAt || !['executed', 'approved'].includes(step.outcome)) return null;
  return LINKS[step.tool]!(id);
}

// M29-03: research briefs (practice data).
export type ResearchBrief = {
  id: string;
  topic: string;
  country: 'IN' | 'AE';
  practice: true;
  competitors: { name: string; positioning: string; priceLevel: 'budget' | 'mid' | 'premium'; channels: string[] }[];
  trends: { term: string; growthPercent: number }[];
  keywords: { keyword: string; interest: number }[];
  learnings: string[];
  runId: string | null;
  createdBy: string;
  createdAt: string;
};

// M29-05: the Data hygiene agent's findings (counts only) and the stale-consent age.
export const HYGIENE_KINDS = ['duplicates', 'emailTypos', 'badEmails', 'badPhones', 'staleConsents', 'names'] as const;
export type HygieneKind = (typeof HYGIENE_KINDS)[number];
export type HygieneOverview = { counts: Record<HygieneKind, number>; staleConsentMonths: number; limits: { min: number; max: number }; canConfigure: boolean; canApply: boolean };
export const HYGIENE_REVIEW = '/audience/duplicates';
