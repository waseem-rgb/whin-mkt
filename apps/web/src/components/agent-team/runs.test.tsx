// @vitest-environment jsdom
// M29-08 Agents › Agent team: runs (plan, steps, review, undo) and the typed tools, in English and Arabic.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoopRun, ToolInfo } from '@/lib/agent-team';
import { RunDetail } from './run-detail';
import { TeamHome } from './team-home';
import { answer, loopRun, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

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

  it('M29 fix #5: outcome codes are words in every language, never raw codes', () => {
    for (const language of ['en', 'ar', 'hi'] as const) {
      const run = loopRun({ outcomeCode: 'ai_invalid_output' });
      run.steps[0] = { ...run.steps[0]!, outcome: 'refused', outcomeCode: 'hygiene_finding_gone' };
      run.steps[1] = { ...run.steps[1]!, outcome: 'refused', outcomeCode: 'some_new_tool_error' };
      const { container, unmount } = renderIn(language, <RunDetail run={run} timeZone="Asia/Dubai" onChange={() => undefined} />);
      const visible = Array.from(container.querySelectorAll('p')).filter((p) => !p.closest('details')).map((p) => p.textContent ?? '').join('\n');
      for (const code of ['ai_invalid_output', 'hygiene_finding_gone', 'some_new_tool_error', 'ai-invalid-output']) expect(visible).not.toContain(code);
      if (language === 'en') {
        expect(visible).toContain('This step could not be done');
      }
      unmount();
    }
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
