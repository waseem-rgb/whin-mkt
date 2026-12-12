// @vitest-environment jsdom
// M29-10 Agents › Agent team › Memory: list, add (personal data refused by the API), erase all, what a run would get; EN and AR.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryView } from '@/lib/agent-team';
import { TeamHome } from './team-home';
import { answer, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

const view = (over: Partial<MemoryView> = {}): MemoryView => ({
  max: 500,
  canEdit: true,
  canErase: true,
  items: [
    { id: 'm1', kind: 'brand', brandId: null, brandName: null, text: 'We never discount more than 30%', source: 'person', agent: null, createdBy: 'Asha Rao', createdAt: '2026-12-10T10:00:00Z', updatedBy: null, updatedAt: '2026-12-10T10:00:00Z' },
    { id: 'm2', kind: 'learning', brandId: null, brandName: null, text: 'Thursday sends get more clicks', source: 'agent', agent: 'optimiser', createdBy: 'Optimisation agent', createdAt: '2026-12-11T10:00:00Z', updatedBy: null, updatedAt: '2026-12-11T10:00:00Z' },
  ],
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Memory (M29-10)', () => {
  it('lists items, shows the refusal of personal data, and what a run would get', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(400, { error: { code: 'agent_memory_personal_data', message: 'Memory cannot hold personal data.', fields: [] } });
      if (String(url).includes('/context')) return answer(200, { blocks: [{ label: 'company_memory', text: '- [brand] We never discount more than 30%' }], used: { memories: ['m1'], voice: false, goals: 0, examples: [] } });
      return answer(200, view());
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="memory" />);
    expect((await screen.findAllByText('We never discount more than 30%')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Optimisation agent (agent)').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add to memory' }));
    fireEvent.change(screen.getByLabelText(/What to remember/), { target: { value: 'Email a@b.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Memory cannot hold personal data.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('From the memory')).toBeTruthy();
  });

  it('erases all after asking', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/erase') && init?.method === 'POST' ? answer(200, { erased: 2 }) : answer(200, view())));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="memory" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Erase all memory' }));
    expect(screen.getByText('Erase everything the agents know?')).toBeTruthy();
    const buttons = screen.getAllByRole('button', { name: 'Erase all memory' });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/v1/agents/memory/erase') && init?.method === 'POST')).toBe(true));
  });

  it('read-only and empty, in Arabic', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, view({ items: [], canEdit: false, canErase: false }))));
    renderIn('ar', <TeamHome timeZone="Asia/Dubai" canConfigure={false} initialTab="memory" />);
    expect(await screen.findByText('لا يعرف الوكلاء شيئًا بعد')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'إضافة إلى الذاكرة' })).toBeNull();
  });
});
