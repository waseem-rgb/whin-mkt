// @vitest-environment jsdom
// M27-06: "Suggest test ideas" — the AI chip with its confidence and reasons, the rule-based label when
// the AI is off, "Use this idea" only where the idea can be made, in EN / AR / HI.
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { TestIdea, TestIdeas } from '@/lib/experiments';
import { WhinUiProviders } from '../whin-ui-providers';
import { TestIdeasButton } from './test-ideas';

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const idea = (kind: TestIdea['kind']): TestIdea => ({ kind, channel: kind === 'journey' ? null : 'email', metric: 'open', hypothesis: `Hypothesis ${kind}`, variants: ['Now', 'Better'], why: 'Never tried', reason: 'untested', baselinePct: 20, minLiftPct: 10, peoplePerVariant: 6510, days: null });
let reply: TestIdeas;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reply = { suggestionId: 's1', source: 'ai', fallback: null, confidence: 0.8, reasons: ['past_tests', 'calculator'], language: 'en', ideas: [idea('subject'), idea('journey')] };
  fetchMock = vi.fn(async () => answer(200, reply));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('M27-06 test ideas', () => {
  it.each(['en', 'ar', 'hi'] as const)('shows AI ideas with the chip and the people needed (%s)', async (locale) => {
    renderIn(locale, <TestIdeasButton />);
    const m = MESSAGES[locale] as Record<string, string>;
    fireEvent.click(screen.getByRole('button', { name: m['experiments.ideas.ask'] }));
    expect(await screen.findByText('Hypothesis subject')).toBeTruthy();
    expect(screen.getAllByRole('region', { name: m['experiments.ideas.title']!.replace('{n}', '1') }).length).toBe(1);
  });

  it('Use this idea only where it can be made; rule-based ideas are labelled', async () => {
    const used: TestIdea[] = [];
    renderIn('en', <TestIdeasButton campaignId="c1" canUse={(i) => i.kind !== 'journey'} onUse={(i) => used.push(i)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest test ideas' }));
    expect((await screen.findAllByText(/About 6,510 people per version/)).length).toBe(2);
    const buttons = screen.getAllByRole('button', { name: 'Use this idea' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(used.map((i) => i.kind)).toEqual(['subject']);
    expect(JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body))).toEqual({ campaignId: 'c1', language: 'en' });
    reply = { ...reply, source: 'rules', fallback: 'ai_off', confidence: null, reasons: ['rules'] };
    fireEvent.click(screen.getByRole('button', { name: 'Suggest test ideas' }));
    expect(await screen.findByText('Rule-based ideas')).toBeTruthy();
    expect(screen.getByText(/The AI is off/)).toBeTruthy();
  });
});
