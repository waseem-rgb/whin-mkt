// @vitest-environment jsdom
// M29-09 Agents › Agent team › Run an agent: simulate first (labelled, shows what each step would do), then run for real.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoopAgent } from '@/lib/agent-team';
import { TeamHome } from './team-home';
import { answer, loopRun, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

const agents: LoopAgent[] = [{ agent: 'hygiene', name: 'Data hygiene agent', fields: [{ key: 'limit', kind: 'number', default: '20' }], max: 5, enabled: true, autonomy: 'limits' }];

const simulated = () => {
  const run = loopRun({ simulation: true, canRunForReal: true, review: { verdict: 'ok', summary: 'Simulation only: nothing was sent, spent or changed.', counts: { done: 0, waiting: 0, simulated: 2, suggested: 0, refused: 0, wouldRun: 1, wouldAsk: 1, sends: 5, spend: '0.00' } } });
  run.steps = run.steps.map((step) => ({ ...step, outcome: 'dry_run', undoable: false, inboxRequestId: null, output: { decision: step.seq === 1 ? 'auto' : 'ask', sends: step.seq === 1 ? 0 : 5, spend: '0' } }));
  return run;
};

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Run an agent (M29-09)', () => {
  it('simulates, labels it and shows what each step would do', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (String(url).endsWith('/v1/agents/loops') ? answer(200, { items: agents, stopped: false }) : answer(200, simulated())));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="run" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Simulate' }));
    expect(await screen.findByText(/Simulation: nothing was sent/)).toBeTruthy();
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/v1/agents/hygiene/runs'))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ params: { limit: 20 }, simulation: true });
    expect(screen.getByText('Would do this on its own')).toBeTruthy();
    expect(screen.getByText('Would ask for approval first')).toBeTruthy();
    expect(screen.getByText(/would send 5 messages/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run for real' })).toBeTruthy();
  });

  it('in Arabic, with agents stopped only simulations can run', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items: agents, stopped: true })));
    renderIn('ar', <TeamHome timeZone="Asia/Dubai" canConfigure initialTab="run" />);
    expect(await screen.findByText('جميع إجراءات الوكلاء متوقفة: يمكن تشغيل المحاكاة فقط.')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'تشغيل الآن' }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByRole('button', { name: 'محاكاة' })).toBeTruthy();
  });

  it('the Campaign agent brief form, and links to the drafts it made (M29-01)', async () => {
    const campaign: LoopAgent = {
      agent: 'campaign',
      name: 'Campaign agent',
      max: 9,
      enabled: true,
      autonomy: 'limits',
      fields: [
        { key: 'name', kind: 'text', required: true },
        { key: 'goal', kind: 'text', required: true },
        { key: 'objective', kind: 'select', options: ['sales', 'retention'], default: 'sales' },
        { key: 'channels', kind: 'select', options: ['email', 'email-sms-ads'], default: 'email' },
        { key: 'startsOn', kind: 'date' },
      ],
    };
    const made = loopRun({ agent: 'campaign', agentName: 'Campaign agent' });
    made.steps = [made.steps[0]!, { ...made.steps[0]!, seq: 2, tool: 'campaigns.draft', actionType: 'draft', undoable: false, output: { id: 'c1' } }];
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (String(url).endsWith('/v1/agents/loops') ? answer(200, { items: [campaign], stopped: false }) : answer(200, made)));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="run" />);
    fireEvent.change(await screen.findByLabelText(/Campaign name/), { target: { value: 'Diwali lamps' } });
    fireEvent.change(screen.getByLabelText(/Goal in your words/), { target: { value: 'Bring back buyers' } });
    fireEvent.change(screen.getByLabelText(/Channels/), { target: { value: 'email-sms-ads' } });
    expect(screen.getByRole('option', { name: 'Bring customers back' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    const links = await screen.findAllByRole('link', { name: 'Open the draft' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/audience/segments/s1', '/campaigns/c1']);
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/v1/agents/campaign/runs'))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ params: { name: 'Diwali lamps', goal: 'Bring back buyers', objective: 'sales', channels: 'email-sms-ads' }, simulation: false });
  });

  it('switches the Optimisation agent on a schedule (M29-02)', async () => {
    const optimiser: LoopAgent = { agent: 'optimiser', name: 'Optimisation agent', max: 7, enabled: true, autonomy: 'limits', fields: [], schedule: { enabled: false, everyHours: 24, runAs: null, lastRunAt: null, lastError: null } };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? answer(200, { items: [{ ...optimiser, schedule: { enabled: true, everyHours: 12, runAs: 'Asha Rao', lastRunAt: null, lastError: null } }], stopped: false })
        : answer(200, { items: [optimiser], stopped: false, canSchedule: true }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="run" />);
    fireEvent.change(await screen.findByLabelText(/How often/), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    expect(await screen.findByText('Runs every 12 hours for Asha Rao.')).toBeTruthy();
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(String(call[0])).toContain('/v1/agents/optimiser/schedule');
    expect(JSON.parse(String(call[1]!.body))).toEqual({ enabled: true, everyHours: 12 });
  });
});
