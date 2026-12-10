// @vitest-environment jsdom
// M25: the Ask your data screens in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { MetricCatalogue, Question } from '@/lib/insights';
import { WhinUiProviders } from '../whin-ui-providers';
import { AskPage } from './ask';
import { MetricsPage } from './metrics';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/insights' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const en = (key: string): string => (MESSAGES.en as Record<string, string>)[key] ?? key;
const ar = (key: string): string => (MESSAGES.ar as Record<string, string>)[key] ?? key;

const catalogue: MetricCatalogue = {
  companyCurrency: 'INR',
  canEditWords: true,
  moneyVisible: true,
  metrics: [
    { key: 'leads', name: 'Leads', meaning: 'Leads created in the period.', formula: 'Count of leads', unit: 'count', money: false, currency: 'none', visible: true, dimensions: ['source', 'day'], filters: [], views: ['leads'], sql: 'WITH a AS (SELECT 1)', builtInWords: ['leads', 'enquiries'], companyWords: [{ id: 'w1', metric: 'leads', word: 'walk-ins', createdBy: 'Owner', createdAt: '2026-12-11T00:00:00Z' }] },
    { key: 'spend', name: 'Spend', meaning: 'Actual spend.', formula: 'Sum of spend', unit: 'money', money: true, currency: 'row', visible: true, dimensions: ['campaign'], filters: [], views: ['spend'], sql: 'WITH a AS (SELECT 2)', builtInWords: ['spend'], companyWords: [] },
  ],
};

describe('M25-02 Metrics page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists every definition with its formula, ways to split, words and SQL; money says per currency', () => {
    renderIn('en', <MetricsPage first={catalogue} />);
    expect(screen.getByRole('heading', { name: 'Leads' })).toBeTruthy();
    expect(screen.getByText('Count of leads')).toBeTruthy();
    expect(screen.getByText(`${en('insights.dim.source')} · ${en('insights.dim.day')}`)).toBeTruthy();
    expect(screen.getByText('walk-ins')).toBeTruthy();
    expect(screen.getByText(en('insights.metrics.perCurrency'))).toBeTruthy();
    expect(screen.getByText('WITH a AS (SELECT 1)')).toBeTruthy();
  });

  it('adds and removes a company word', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(201, { id: 'w2', metric: 'leads', word: 'footfall' });
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return answer(200, catalogue);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MetricsPage first={catalogue} />);
    fireEvent.change(screen.getByLabelText(en('insights.metrics.word')), { target: { value: 'footfall' } });
    fireEvent.click(screen.getByRole('button', { name: en('insights.metrics.add') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/metrics/words', expect.objectContaining({ method: 'POST' })));
    fireEvent.click(screen.getByRole('button', { name: en('insights.metrics.remove').replace('{word}', 'walk-ins') }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/metrics/words/w1', expect.objectContaining({ method: 'DELETE' })));
  });

  it('Arabic: the page reads in Arabic; no add form without company:edit', () => {
    renderIn('ar', <MetricsPage first={{ ...catalogue, canEditWords: false }} />);
    expect(screen.getByRole('heading', { name: ar('insights.title') })).toBeTruthy();
    expect(screen.queryByText(ar('insights.metrics.addTitle'))).toBeNull();
  });
});

const asked: Question = {
  id: 'q1',
  conversationId: 'c1',
  question: 'Leads by source last month',
  language: 'en',
  status: 'answered',
  kind: 'plan',
  plan: { metric: 'leads', groupBy: 'source' },
  answer: {
    text: 'Leads last month by source: form is highest with 2, out of 2.',
    figures: [],
    chart: { type: 'bar', label: 'Leads · source', categories: [{ id: 'form|', label: 'form' }, { id: 'ads|', label: 'ads' }], series: [{ id: 'now', label: 'last month', tone: 'brand', points: [{ level: '100.00', valueText: '2' }, { level: '50.00', valueText: '1' }] }], highText: '2.00', lowText: '0', tableLabel: 'source' },
    table: { columns: [{ key: 'key', label: 'source', numeric: false }, { key: 'value', label: 'Leads', numeric: true }], rows: [{ key: 'form', value: '2' }, { key: 'ads', value: '1' }] },
    truncated: false,
  },
  working: { kind: 'plan', sql: 'WITH a AS (SELECT key FROM insights.leads t)', views: ['leads'], role: 'whinmkt_insights', timeoutMs: 5000, rowLimit: 1000, costLimit: 2000000, ms: 3, rows: 2, range: { from: '2026-11-01', to: '2026-11-30' } },
  errorCode: null,
  createdAt: '2026-12-11T00:00:00Z',
};

describe('M25-01 Ask page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks a question and shows the answer, its table and the working; history is listed', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return answer(200, asked);
      return answer(200, { items: [{ id: 'c1', title: asked.question, updatedAt: asked.createdAt, questions: 1 }] });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AskPage conversations={[]} first={null} />);
    expect(screen.getByText(en('insights.ask.noHistory'))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(en('insights.ask.question')), { target: { value: asked.question } });
    fireEvent.click(screen.getByRole('button', { name: en('insights.ask.send') }));
    await waitFor(() => expect(screen.getByText(asked.answer.text)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/insights/ask', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByRole('columnheader', { name: 'Leads' })).toBeTruthy();
    expect(screen.getByText(en('insights.ask.working'))).toBeTruthy();
    expect(screen.getByText('WITH a AS (SELECT key FROM insights.leads t)')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: en('insights.ask.delete').replace('{title}', asked.question) })).toBeTruthy());
  });

  it('Arabic: the page and the examples are in Arabic', () => {
    renderIn('ar', <AskPage conversations={[]} first={null} />);
    expect(screen.getByText(ar('insights.ask.example1'))).toBeTruthy();
    expect(screen.getByRole('button', { name: ar('insights.ask.send') })).toBeTruthy();
  });
});
