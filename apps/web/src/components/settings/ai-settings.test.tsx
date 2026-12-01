// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { AiSettings, type AiSettingsAnswer } from './ai-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/ai' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const agent = (key: string, extra = {}) => ({ agent: key, name: key, enabled: true, autonomy: 'approve' as const, dailyActions: 20, dailySends: 0, dailySpend: '0.00', locked: false, isDefault: true, ...extra });

const data: AiSettingsAnswer = {
  provider: { id: 'fake', model: 'fake-model', region: 'local', fallbacks: [] },
  companyCountry: 'IN',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  settings: { piiRedaction: true, aiProcessing: 'in-region-only', monthlyBudget: '25.00', budgetIsDefault: true },
  agents: ['strategist', 'content', 'audience', 'journey', 'compliance', 'ads', 'lead', 'analyst', 'social'].map((key) => agent(key, key === 'compliance' ? { locked: true } : {})),
  usage: { month: '2026-12', total: { agent: 'all', calls: 2, inputTokens: 300, outputTokens: 40, cost: '0.000380' }, byAgent: [{ agent: 'audience', calls: 2, inputTokens: 300, outputTokens: 40, cost: '0.000380' }] },
};

describe('Settings → AI & agents (M02-05)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'AI settings', 'Compliance guard', 'Always on', 'Run a test agent'],
    ['ar', 'إعدادات الذكاء الاصطناعي', 'حارس الامتثال', 'يعمل دائمًا', 'تشغيل وكيل تجريبي'],
    ['hi', 'AI सेटिंग्स', 'कंप्लायंस गार्ड', 'हमेशा चालू', 'टेस्ट एजेंट चलाएँ'],
  ] as const)('shows the provider, the 9 agents with the Compliance guard always on, and the test run for Owners (%s)', (locale, title, guard, alwaysOn, testRun) => {
    renderIn(locale, <AiSettings initial={data} canEdit numberFormat="lakh" />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getAllByText(guard).length).toBeGreaterThan(0);
    expect(screen.getAllByText(alwaysOn).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: testRun })).toBeInTheDocument();
  });

  it('others see it read only: no Save, no test run', () => {
    renderIn('en', <AiSettings initial={data} canEdit={false} numberFormat="lakh" />);
    expect(screen.getByText('Only an Owner can change these settings. You can see them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Run a test agent' })).toBeNull();
    expect(screen.getByLabelText('Hide personal data from the AI (emails, phone numbers, contact names)')).toBeDisabled();
  });

  it('an Owner saves the budget and redaction; a bad amount is refused before sending', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ...data, settings: { ...data.settings, monthlyBudget: '40.00', piiRedaction: false, budgetIsDefault: false } }));
    renderIn('en', <AiSettings initial={data} canEdit numberFormat="lakh" />);
    const budget = screen.getByLabelText('Monthly AI budget (USD)');
    fireEvent.change(budget, { target: { value: '4,0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter an amount such as 25 or 25.00.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(budget, { target: { value: '40' } });
    fireEvent.click(screen.getByLabelText('Hide personal data from the AI (emails, phone numbers, contact names)'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/ai/settings');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ piiRedaction: false, aiProcessing: 'in-region-only', monthlyBudget: '40' });
  });

  it('the test run is a preview by default and shows the steps', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, {
        id: 'r1',
        status: 'done',
        dryRun: true,
        outcomeCode: null,
        answer: { summary: 'About 120 customers in India.' },
        cost: '0.000380',
        steps: [
          { seq: 1, kind: 'model', tool: null, outcome: 'ok', outcomeCode: null, inputTokens: 100, outputTokens: 20, cost: '0.0001', output: null },
          { seq: 2, kind: 'tool', tool: 'segments.preview', outcome: 'executed', outcomeCode: null, inputTokens: 0, outputTokens: 0, cost: '0', output: {} },
        ],
      }),
    );
    renderIn('en', <AiSettings initial={data} canEdit numberFormat="lakh" />);
    expect(screen.getByLabelText('Preview only (change nothing)')).toBeChecked();
    fireEvent.change(screen.getByLabelText('What should the agent do?'), { target: { value: 'Customers in India' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('About 120 customers in India.')).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ agent: 'audience', input: 'Customers in India', dryRun: true });
    expect(screen.getAllByText('segments.preview').length).toBeGreaterThan(0);
  });
});
