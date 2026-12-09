// @vitest-environment jsdom
// QA-18: Home says when figures it should show could not be loaded (they used to just disappear).
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { translator } from '@/i18n/translate';
import { WhinUiProviders } from '@/components/whin-ui-providers';

const answers = new Map<string, unknown>();
vi.mock('server-only', () => ({}));
vi.mock('@/i18n/server', () => ({ getI18n: async () => ({ locale: 'en', t: translator(MESSAGES.en) }) }));
vi.mock('@/components/system-status', () => ({ readHealth: async () => ({ api: 'ok', database: 'ok' }), SystemStatus: () => null }));
vi.mock('@/components/home-top-apps', () => ({ HomeTopApps: () => null }));
vi.mock('@/components/analytics/home-figures', () => ({ HomeFiguresCard: () => <p>Key figures</p> }));
vi.mock('@/components/autopilot/home-proposals', () => ({ HomeProposals: () => null }));
vi.mock('@/lib/request-context', () => ({
  serverGet: async (path: string) => (answers.has(path) ? answers.get(path) : null),
  loadSession: async () => ({
    status: 'signed-in',
    session: { user: { id: 'u1' }, company: { id: 'c1', timeZone: 'Asia/Kolkata', numberFormat: 'lakh' }, permissions: ['analytics:view'] },
  }),
}));

const { default: HomePage } = await import('./page');

async function show() {
  render(
    <I18nProvider locale="en" messages={MESSAGES.en}>
      <WhinUiProviders>{await HomePage()}</WhinUiProviders>
    </I18nProvider>,
  );
}

describe('Home (QA-18)', () => {
  afterEach(() => answers.clear());

  it('says so when the key figures could not be loaded', async () => {
    answers.set('/v1/inbox/count', { count: 0 });
    answers.set('/v1/autopilot/mode', { mode: 'manual' });
    await show();
    expect(screen.getByText('Some of your figures could not be loaded. Reload the page to try again.')).toBeInTheDocument();
  });

  it('shows the figures and no notice when everything loads', async () => {
    answers.set('/v1/inbox/count', { count: 0 });
    answers.set('/v1/autopilot/mode', { mode: 'manual' });
    answers.set('/v1/analytics/home', { from: '2026-11-01' });
    await show();
    expect(screen.getByText('Key figures')).toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });
});
