// @vitest-environment jsdom
// M27-03: the sample-size calculator (the answer from the API, the fields' errors shown) and what a
// test's numbers say (recommended action, confidence, lift, a failed guardrail) in EN / AR / HI.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Assessment } from '@/lib/experiments';
import { WhinUiProviders } from '../whin-ui-providers';
import { AssessmentView } from './assessment-view';
import { SampleSizeCalculator } from './sample-size-calculator';

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const assessment: Assessment = {
  method: 'fixed',
  leader: 'B',
  confidence: 0.995,
  p: 0.005,
  lift: { diff: 0.1, low: 0.06, high: 0.14, relative: 0.5, relLow: 0.3, relHigh: 0.7, arm: 'B', against: 'A' },
  bayes: null,
  guardrails: [
    { code: 'enough_people', passed: true, params: { have: 1000, need: 100, successes: 200, needSuccesses: 10 } },
    { code: 'sample_ratio', passed: false, params: { p: 0.0001 } },
  ],
  winner: null,
  recommendation: { code: 'check_setup', params: {} },
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('M27-03 experiments UI', () => {
  it('the calculator sends the figures and shows people per version, total and days', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { perVariant: 6510, total: 13020, days: 14, alphaPerComparison: 0.05, target: 0.22 }));
    renderIn('en', <SampleSizeCalculator />);
    fireEvent.change(screen.getByLabelText(/Current rate/), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Work it out' }));
    expect(await screen.findByText('6,510 people per version.')).toBeTruthy();
    expect(screen.getByText(/13,020 in total\. About 14 days\./)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/experiments/sample-size');
    expect(JSON.parse(String(init.body))).toMatchObject({ baselinePct: 20, variants: 2 });
  });

  it("the server's field errors are shown by the field", async () => {
    fetchMock.mockResolvedValueOnce(answer(400, { error: { code: 'invalid_fields', message: 'Check the fields', fields: [{ field: 'baselinePct', code: 'field_invalid', message: 'This value is not valid.' }] } }));
    renderIn('en', <SampleSizeCalculator />);
    fireEvent.click(screen.getByRole('button', { name: 'Work it out' }));
    await waitFor(() => expect(screen.getByText('This value is not valid.')).toBeTruthy());
  });

  it.each(['en', 'ar', 'hi'] as const)('the assessment in %s: action, confidence, lift and the failed check', (locale) => {
    renderIn(locale, <AssessmentView assessment={assessment} />);
    const m = MESSAGES[locale] as Record<string, string>;
    expect(screen.getByText(m['experiments.recShort.checkSetup']!)).toBeTruthy();
    expect(screen.getByText(m['experiments.rec.checkSetup']!)).toBeTruthy();
    expect(document.body.textContent).toContain('99.5%');
    expect(document.body.textContent).toContain('+50.0%');
    expect(document.querySelector('.experiments-guard-failed')?.textContent).toContain(m['experiments.guard.failed']!);
  });
});
