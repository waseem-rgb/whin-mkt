// @vitest-environment jsdom
// M23-09: the Predicted clicks tab — each channel's model with its honest check or what is
// missing, Retrain, scoring pasted text — and the score card on a template (English and Arabic).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { ScoreModels, ScoreResult } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { ScoreCard } from './score-card';
import { ScoresTab } from './scores-tab';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const email = { channel: 'email' as const, status: 'ready' as const, version: 2, trainedAt: '2026-12-11T04:00:00Z', trainedBy: null, sends: 35, holdout: 7, maeModel: 0.01, maeNaive: 0.02, beatsNaive: true };
const models: ScoreModels = {
  items: [email, { channel: 'whatsapp', status: 'none' }, { channel: 'sms', status: 'refused', version: 1, sends: 4, reason: 'too_few_sends', have: 4, need: 30 }],
  can: { train: true },
};
const result: ScoreResult = { channel: 'email', available: true, model: email, rate: 0.084, low: 0.06, high: 0.11, percentile: 82, raises: [{ feature: 'question', present: true, effect: 0.03 }], lowers: [{ feature: 'length', present: true, effect: -0.01 }], beatsNaive: false };

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio predicted clicks (M23-09)', () => {
  it('shows each model, what is missing, Retrain, and scores pasted text', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, models)).mockResolvedValueOnce(answer(200, result));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <ScoresTab models={models} timeZone="UTC" />);
    expect(screen.getByText('Better than a plain guess')).toBeTruthy();
    expect(screen.getByText('Not enough sends to predict: 4 sends to 50 or more people; 30 are needed.')).toBeTruthy();
    expect(screen.getByText('No model yet. It is fitted every day, or press Retrain.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retrain' }));
    await waitFor(() => expect(fetchMock.mock.calls[0]![0]).toContain('/v1/studio/scores/train'));
    fireEvent.change(screen.getByLabelText('Message text'), { target: { value: 'Ready for the new season? Shop now.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Predict clicks' }));
    await waitFor(() => expect(screen.getByText('Predicted click rate 8.4%')).toBeTruthy());
    expect(screen.getByText('(likely between 6.0% and 11.0%)')).toBeTruthy();
    expect(screen.getByText('Better than 82% of your past sends on this channel.')).toBeTruthy();
    expect(screen.getByText('Asking a question')).toBeTruthy();
    expect(screen.getAllByText('No better than a plain guess').length).toBeGreaterThan(0);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toEqual({ channel: 'email', language: 'en', text: 'Ready for the new season? Shop now.' });
  });

  it('the template card scores the saved template; a refusal says what is missing (Arabic)', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { channel: 'sms', available: false, model: models.items[2] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <ScoreCard templateId="t1" channel="sms" />);
    fireEvent.click(screen.getByRole('button', { name: 'توقّع النقرات' }));
    await waitFor(() => expect(screen.getByText('لا توجد رسائل كافية للتنبؤ: 4 رسالة إلى 50 شخصًا أو أكثر؛ المطلوب 30.')).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ templateId: 't1' });
  });
});
