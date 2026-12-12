import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { LoopRun, LoopStep } from '@/lib/agent-team';
import { WhinUiProviders } from '../whin-ui-providers';

/** Test helpers for the agent team screens. */
export function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
export const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const step = (over: Partial<LoopStep>): LoopStep => ({
  seq: 1,
  phase: 'execute',
  kind: 'tool',
  tool: 'segments.create',
  toolKind: 'write',
  actionType: 'segment',
  summary: null,
  reason: 'Lapsed buyers are worth a win-back',
  input: { name: 'Lapsed buyers' },
  output: { id: 's1' },
  outcome: 'executed',
  outcomeCode: null,
  policy: { decision: 'auto', reasons: ['policy_auto'], actionType: 'segment' },
  inboxRequestId: null,
  approvedBy: null,
  approvedAt: null,
  undoable: true,
  undoneAt: null,
  undoneBy: null,
  cost: '0.00',
  ...over,
});

export const loopRun = (over: Partial<LoopRun> = {}): LoopRun => ({
  id: 'r1',
  agent: 'campaign',
  agentName: 'Campaign agent',
  simulation: false,
  status: 'done',
  outcomeCode: null,
  goal: 'Win back lapsed buyers',
  trigger: 'person',
  params: null,
  plan: { source: 'model', summary: 'Make a segment, then ask to send.', steps: [] },
  review: { verdict: 'attention', summary: '1 action done, 1 waiting for approval.', counts: { done: 1, waiting: 1, simulated: 0, suggested: 0, refused: 0, wouldRun: 0, wouldAsk: 0, sends: 0, spend: '0.00' } },
  answer: null,
  onBehalfOf: 'Asha Rao',
  startedAt: '2026-12-12T10:00:00Z',
  finishedAt: '2026-12-12T10:00:05Z',
  realRunId: null,
  fromSimulation: null,
  canRunForReal: false,
  steps: [
    step({}),
    step({ seq: 2, tool: 'campaigns.send', actionType: 'send', outcome: 'approval_requested', undoable: false, inboxRequestId: 'q1', reason: 'Send the win-back', policy: { decision: 'ask', reasons: ['policy_ask'], actionType: 'send' } }),
  ],
  ...over,
});

