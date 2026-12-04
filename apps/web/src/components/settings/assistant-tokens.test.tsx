// @vitest-environment jsdom
// M17-04 Settings → Assistants: make a token (shown once, with how to connect); Arabic words.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type AssistantToken, AssistantTokens } from './assistant-tokens';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/assistants' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const token: AssistantToken = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Claude on my laptop',
  prefix: 'whmkt_Ab12',
  scope: 'read',
  owner: { id: 'u1', name: 'Priya' },
  mine: true,
  status: 'active',
  createdAt: '2026-12-01T08:00:00.000Z',
  expiresAt: '2027-03-01T08:00:00.000Z',
  lastUsedAt: null,
  calls: 0,
  revokedAt: null,
  revokedBy: null,
};
const PLACEHOLDER = `whmkt_${'x'.repeat(43)}`;

describe('Settings → Assistants (M17-04)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('makes a token and shows it once with the server address', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(answer(201, { token: PLACEHOLDER, item: { ...token, id: '22222222-2222-4222-8222-222222222222', name: 'Desk' } }));
    renderIn('en', <AssistantTokens initial={{ items: [token], can: { manage: false } }} timeZone="Asia/Kolkata" mcpUrl="http://localhost:4200/v1/mcp" />);
    expect(screen.getAllByText('Claude on my laptop').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Make a token' })[0]!);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Desk' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Make a token' }).at(-1)!);
    await waitFor(() => expect(screen.getByText(PLACEHOLDER)).toBeTruthy());
    expect(screen.getByText('http://localhost:4200/v1/mcp')).toBeTruthy();
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(body).toEqual({ name: 'Desk', scope: 'read', days: 90 });
  });

  it('Arabic shows the Arabic words and status', async () => {
    renderIn('ar', <AssistantTokens initial={{ items: [token], can: { manage: false } }} timeZone="Asia/Dubai" mcpUrl="http://localhost:4200/v1/mcp" />);
    expect(screen.getAllByText('مساعدو الذكاء الاصطناعي (MCP)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('نشط').length).toBeGreaterThan(0);
  });
});
