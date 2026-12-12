// @vitest-environment jsdom
// M27-04: a bandit's shares over time, its chance to be best and expected loss per version, and the
// plain note that a bandit optimises rather than measures (no p-value) — in EN / AR / HI.
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Assessment } from '@/lib/experiments';
import { WhinUiProviders } from '../whin-ui-providers';
import { AssessmentView } from './assessment-view';
import { BanditSteps } from './bandit-steps';

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const assessment: Assessment = {
  method: 'bayesian',
  leader: 'B',
  confidence: 0.93,
  p: null,
  lift: null,
  bayes: { probBest: { A: 0.07, B: 0.93 }, expectedLoss: { A: 0.012, B: 0.0004 } },
  guardrails: [],
  winner: null,
  recommendation: { code: 'keep_running', params: {} },
};
const steps = [
  { step: 1, kind: 'wave' as const, shares: { A: 0.5, B: 0.5 }, people: 2, at: '2027-01-05T04:30:00.000Z' },
  { step: 2, kind: 'wave' as const, shares: { A: 0.2, B: 0.8 }, people: 2, at: '2027-01-05T05:30:00.000Z' },
  { step: 5, kind: 'final' as const, shares: { A: 0.07, B: 0.93 }, people: null, at: '2027-01-05T08:30:00.000Z' },
];

describe('M27-04 bandit display', () => {
  it('shows each wave’s shares, the chance to be best and expected loss, and the note (EN)', () => {
    renderIn('en', (
      <>
        <AssessmentView assessment={assessment} bandit />
        <BanditSteps steps={steps} labels={['A', 'B']} />
      </>
    ));
    expect(screen.getByText(/A: 7\.0% \(loss 1\.20%\) · B: 93\.0% \(loss 0\.04%\)/)).toBeTruthy();
    expect(screen.getByText(/no p-value is shown/)).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Share of each version over time' })).toBeTruthy();
    expect(screen.getByText('Wave 2')).toBeTruthy();
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('Final choice')).toBeTruthy();
  });

  it('reads in Arabic and Hindi', () => {
    const ar = renderIn('ar', <BanditSteps steps={steps} labels={['A', 'B']} />);
    expect(screen.getByText('الدفعة 2')).toBeTruthy();
    ar.unmount();
    renderIn('hi', <AssessmentView assessment={assessment} bandit />);
    expect(screen.getByText(/p-वैल्यू नहीं/)).toBeTruthy();
  });
});
