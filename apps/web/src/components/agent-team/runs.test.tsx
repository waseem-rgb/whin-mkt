// @vitest-environment jsdom
// M29-08 Agents › Agent team: runs (plan, steps, review, undo) and the typed tools, in English and Arabic.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoopRun, LoopStep, ToolInfo } from '@/lib/agent-team';
import { RunDetail } from './run-detail';
import { TeamHome } from './team-home';
import { answer, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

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

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Runs (M29-08)', () => {
  it('shows the plan, every step with why and the policy, and the review', () => {
    renderIn('en', <RunDetail run={loopRun()} timeZone="Asia/Kolkata" onChange={() => undefined} />);
    expect(screen.getByText(/Make a segment, then ask to send/)).toBeTruthy();
    expect(screen.getByText('Why: Lapsed buyers are worth a win-back')).toBeTruthy();
    expect(screen.getByText('Waiting for approval', { selector: '.status-chip, span' })).toBeTruthy();
    expect(screen.getByText(/The policy says ask first/)).toBeTruthy();
    expect(screen.getByText('Open in Inbox')).toBeTruthy();
    expect(screen.getByText('1 action done, 1 waiting for approval.')).toBeTruthy();
    expect(screen.getByText('Needs a look')).toBeTruthy();
  });

  it('undoes a step', async () => {
    const undone = loopRun();
    undone.steps[0] = { ...undone.steps[0]!, undoable: false, undoneAt: '2026-12-12T10:05:00Z', undoneBy: 'Asha Rao' };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer(200, undone));
    vi.stubGlobal('fetch', fetchMock);
    let latest: LoopRun | null = null;
    renderIn('en', <RunDetail run={loopRun()} timeZone="Asia/Kolkata" onChange={(run) => (latest = run)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(latest).not.toBeNull());
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/v1/agents/runs/r1/steps/1/undo');
  });

  it('labels a simulation in Arabic', () => {
    renderIn('ar', <RunDetail run={loopRun({ simulation: true, canRunForReal: true })} timeZone="Asia/Dubai" onChange={() => undefined} />);
    expect(screen.getByText('محاكاة')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تشغيل فعلي' })).toBeTruthy();
  });

  it('lists runs and the tools', async () => {
    const tool: ToolInfo = { name: 'segments.create', description: 'Create a segment', kind: 'write', actionType: 'segment', permission: 'segments:edit', agents: [{ key: 'campaign', name: 'Campaign agent' }], limits: null, inputSchema: {}, outputSchema: {}, undoable: true, preview: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/v1/agents/tools')) return answer(200, { items: [tool] });
        const { steps: _steps, ...row } = loopRun();
        return answer(200, { items: [row] });
      }),
    );
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="runs" />);
    expect((await screen.findAllByText('Win back lapsed buyers')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }));
    expect((await screen.findAllByText('segments.create')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Make segments').length).toBeGreaterThan(0);
  });
});
