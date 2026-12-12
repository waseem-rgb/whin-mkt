// @vitest-environment jsdom
// M27-02: the Experiments list (campaign A/B and multivariate tests next to journey, page and offer
// tests, with status, confidence and the recommended action), a new journey test sent with its
// versions, the actions of a running test, and the cells of a multivariate test.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { ExperimentTest, TestOptions, TestsPage } from '@/lib/experiments';
import { gridOf } from '../campaigns/campaign-ab-tests';
import { WhinUiProviders } from '../whin-ui-providers';
import { TestsPanel } from './tests-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => '/experiments' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const journeyTest: ExperimentTest = {
  id: 't1',
  kind: 'journey',
  name: 'Welcome journeys',
  brandId: 'b1',
  method: 'fixed',
  outcomeDays: 7,
  bandit: false,
  banditSteps: null,
  status: 'running',
  arms: [
    { label: 'A', ref: 'j1', name: 'Welcome A', refStatus: 'live', share: 0.5, n: 120, x: 12, rate: 0.1 },
    { label: 'B', ref: 'j2', name: 'Welcome B', refStatus: 'live', share: 0.5, n: 118, x: 20, rate: 0.17 },
  ],
  assessment: { method: 'fixed', leader: 'B', confidence: 0.9, p: 0.1, lift: { diff: 0.07, low: -0.01, high: 0.15, relative: 0.7, relLow: null, relHigh: null, arm: 'B', against: 'A' }, bayes: null, guardrails: [], winner: null, recommendation: { code: 'wait_for_end', params: {} } },
  startedAt: '2026-12-01T10:00:00Z',
  endedAt: null,
  winner: null,
  applied: null,
  createdBy: 'Asha',
  updatedAt: '2026-12-01T10:00:00Z',
  can: { edit: false, start: false, stop: true, complete: true, apply: false },
};
const page: TestsPage = {
  items: [journeyTest],
  abTests: [{ id: 'ab1', campaignId: 'c1', campaignName: 'Winter sale', brandId: 'b1', name: 'Subject grid', variable: 'multivariate', channel: 'email', metric: 'open', delivery: 'real', method: 'fixed', status: 'running', cells: 6, winner: null, assessment: null }],
  can: { create: true },
};
const options: TestOptions = { journeys: [{ id: 'j1', brandId: 'b1', name: 'Welcome A' }, { id: 'j2', brandId: 'b1', name: 'Welcome B' }, { id: 'j3', brandId: 'b2', name: 'Other brand' }], pages: [], offers: [] };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith('/v1/experiments/tests') && (!init?.method || init.method === 'GET')) return answer(200, page);
    if (path.endsWith('/v1/experiments/options')) return answer(200, options);
    if (path.endsWith('/v1/experiments/tests') && init?.method === 'POST') return answer(201, { ...journeyTest, id: 't2', status: 'draft', can: { edit: true, start: true, stop: false, complete: false, apply: false } });
    if (path.endsWith('/status')) return answer(200, { ...journeyTest, status: 'completed', winner: { label: 'B', by: 'Asha' }, can: { edit: false, start: false, stop: false, complete: false, apply: true } });
    return answer(404, { error: { code: 'not_found', message: 'Not found', fields: [] } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('M27-02 Experiments list', () => {
  it.each(['en', 'ar', 'hi'] as const)('lists campaign tests and journey tests with status and action (%s)', async (locale) => {
    renderIn(locale, <TestsPanel />);
    const m = MESSAGES[locale] as Record<string, string>;
    expect(await screen.findAllByText('Welcome journeys')).not.toHaveLength(0);
    expect(screen.getAllByText('Subject grid').length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain(m['experiments.kind.multivariate']!.replace('{n}', '6'));
    expect(document.body.textContent).toContain(m['experiments.recShort.waitForEnd']!);
    expect(document.body.textContent).toContain('90.0%');
  });

  it('a new journey test: versions of one brand only, sent with its kind', async () => {
    renderIn('en', <TestsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'New test' }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText(/^Name/), { target: { value: 'Welcome' } });
    await waitFor(() => expect(within(sheet).getAllByRole('option', { name: 'Welcome A' }).length).toBeGreaterThan(0));
    fireEvent.change(within(sheet).getByLabelText(/^Version A/), { target: { value: 'j1' } });
    // Version B offers only journeys of the same brand.
    const second = within(sheet).getByLabelText(/^Version B/);
    expect(within(second).queryByRole('option', { name: 'Other brand' })).toBeNull();
    fireEvent.change(second, { target: { value: 'j2' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/v1/experiments/tests') && init?.method === 'POST')).toBe(true));
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/v1/experiments/tests') && init?.method === 'POST')![1].body));
    expect(sent).toEqual({ name: 'Welcome', kind: 'journey', arms: ['j1', 'j2'], method: 'fixed', outcomeDays: 7, bandit: false });
  });

  it('a running test: figures per version, then complete with the chosen winner', async () => {
    renderIn('en', <TestsPanel />);
    fireEvent.click((await screen.findAllByText('Welcome journeys'))[0]!);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('118')).toBeTruthy();
    fireEvent.change(within(sheet).getByLabelText(/^Winner/), { target: { value: 'B' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Complete with this winner' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/t1/status'))).toBe(true));
    expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/t1/status'))![1].body))).toEqual({ action: 'complete', winner: 'B' });
  });

  it('multivariate cells: every subject with every content, split evenly to 100 %', () => {
    const cells = gridOf(['Hi', 'Hello', 'Hey'], ['One', 'Two', 'Three']);
    expect(cells).toHaveLength(9);
    expect(cells[4]).toMatchObject({ subject: 'Hello', content: 'Two' });
    expect(cells.reduce((sum, c) => sum + Math.round(Number(c.share) * 10), 0)).toBe(1000);
  });
});
