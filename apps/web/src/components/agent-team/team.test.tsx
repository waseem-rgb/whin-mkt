// @vitest-environment jsdom
// M29 Agents › Agent team: policies and the kill switch (M29-07), in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { ACTION_TYPES, type PoliciesView } from '@/lib/agent-team';
import { WhinUiProviders } from '../whin-ui-providers';
import { TeamHome } from './team-home';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

export function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
export const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const policies = (over: Partial<PoliciesView> = {}): PoliciesView => ({
  canEdit: true,
  currency: 'INR',
  stopped: false,
  stoppedBy: null,
  stoppedAt: null,
  policies: ACTION_TYPES.map((type) => ({
    actionType: type,
    decision: type === 'delete' ? 'never' : ['read', 'draft', 'segment', 'memory'].includes(type) ? 'auto' : 'ask',
    autoSpendMax: null,
    isDefault: true,
    updatedBy: null,
    updatedAt: null,
    allowed: type === 'read' ? ['auto', 'never'] : ['auto', 'ask', 'never'],
    spendLine: type === 'spend' || type === 'budget_change',
    tools: type === 'segment' ? ['segments.create'] : [],
  })),
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Policies (M29-07)', () => {
  it('lists the policy per kind of action with the kill switch', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const view = policies();
        view.policies = view.policies.map((row) => (row.actionType === 'spend' ? { ...row, decision: 'auto', autoSpendMax: '500.00', isDefault: false, updatedBy: 'Asha Rao', updatedAt: '2026-12-12T10:00:00Z' } : row));
        return answer(200, view);
      }
      return answer(200, policies());
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="policies" />);
    expect((await screen.findAllByText('Send to customers')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ask first').length).toBeGreaterThan(0);
    expect(screen.getByText('Stop all agents')).toBeTruthy();
  });

  it('shows the kill switch as stopped, in Arabic', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, policies({ stopped: true, stoppedBy: 'Asha Rao', stoppedAt: '2026-12-12T10:00:00Z', canEdit: false }))));
    renderIn('ar', <TeamHome timeZone="Asia/Dubai" canConfigure={false} initialTab="policies" />);
    expect(await screen.findByText('متوقف')).toBeTruthy();
    expect(screen.getByText('يمكن للمالك فقط تغيير هذه الإعدادات.')).toBeTruthy();
    expect(screen.queryByText('إيقاف جميع الوكلاء')).toBeNull();
  });

  it('asks before stopping every agent', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST' ? answer(200, policies({ stopped: true, stoppedBy: 'Asha Rao', stoppedAt: '2026-12-12T10:00:00Z' })) : answer(200, policies())));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="policies" />);
    fireEvent.click(await screen.findByText('Stop all agents'));
    expect(screen.getByText('Stop every agent action?')).toBeTruthy();
    const buttons = screen.getAllByRole('button', { name: 'Stop all agents' });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/v1/agents/stop') && init?.method === 'POST')).toBe(true));
    expect(await screen.findByText('Stopped')).toBeTruthy();
  });
});
