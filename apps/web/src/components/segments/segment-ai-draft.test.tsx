// @vitest-environment jsdom
// M01-07: "Describe your audience" in the segment builder: draft → AI chip → Accept / Change loads
// the rules (not saved), Dismiss leaves the builder alone, Undo puts the rules back; EN / AR / HI.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import type { SegmentDraft } from './segment-ai-draft';
import { type BuilderContext, SegmentBuilder } from './segment-builder';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/audience/segments/new' }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const context: BuilderContext = { fields: [], brands: [{ id: 'b1', name: 'Lotus' }], owners: [], references: [] };
const preview = { matched: 20, count: 12, excluded: 8, marketableFor: ['email'], includeNonConsented: false, sample: [], tookMs: 5 };
const draft: SegmentDraft = {
  runId: 'r1',
  rules: {
    version: 1,
    root: {
      op: 'and',
      rules: [
        { type: 'field', field: 'city', operator: 'equals', value: 'Dubai' },
        { type: 'event', event: 'purchase', did: true, atLeast: 2 },
        { type: 'event', event: 'purchase', did: false, lastDays: 90 },
      ],
    },
  },
  marketableFor: ['whatsapp'],
  explanation: 'Customers in Dubai who bought at least twice, but not in the last 90 days.',
  description: 'City is “Dubai” and bought at least 2 times and not bought in the last 90 days',
  confidence: '0.88',
  reasons: ['City is Dubai.'],
  notCovered: [],
  warnings: [{ code: 'unknown_city', params: { city: 'Dubai' } }],
  preview: { count: 12, matched: 20, excluded: 8 },
};

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const builder = (overrides: Partial<Parameters<typeof SegmentBuilder>[0]> = {}) => (
  <SegmentBuilder segment={null} context={context} canEdit canDraft canIncludeNonConsented={false} canViewContacts brandRequired={false} grouping="international" {...overrides} />
);

let fetchMock: ReturnType<typeof vi.fn>;
let draftAnswer: Response;
beforeEach(() => {
  draftAnswer = answer(200, draft);
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/v1/segments/preview')) return answer(200, preview);
    if (url.endsWith('/v1/segments/draft')) return draftAnswer;
    return answer(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const conditions = () => screen.getAllByRole('group', { name: 'Condition' }).length;
const saved = () => fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/v1/segments') && init?.method === 'POST');

async function askForDraft() {
  fireEvent.change(screen.getByLabelText('Who should be in this segment?'), { target: { value: 'Dubai customers who bought twice but not in 90 days' } });
  fireEvent.click(screen.getByRole('button', { name: 'Draft with AI' }));
  await screen.findByText(draft.explanation);
}

describe('Segment from plain words (M01-07)', () => {
  it('drafts, shows confidence, why and the count; Accept loads the rules without saving; Undo puts them back', async () => {
    renderIn('en', builder());
    expect(conditions()).toBe(1);
    await askForDraft();
    const body = JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/draft'))![1].body));
    expect(body).toEqual({ prompt: 'Dubai customers who bought twice but not in 90 days', language: 'en' });
    expect(screen.getByText(/High confidence/)).toBeTruthy();
    expect(screen.getByText(draft.description)).toBeTruthy();
    expect(screen.getByText('8 left out for missing consent', { exact: false })).toBeTruthy();
    // Warnings open the reasons at once.
    expect(screen.getByText('No contacts are in “Dubai” yet: check the spelling.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(conditions()).toBe(3);
    expect(screen.getByText('Loaded into the rules below: not saved yet')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'WhatsApp' }) as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(JSON.parse(String(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/preview')).at(-1)![1].body)).rules).toEqual(draft.rules));
    expect(saved()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(conditions()).toBe(1);
    expect((screen.getByRole('checkbox', { name: 'WhatsApp' }) as HTMLInputElement).checked).toBe(false);
  });

  it('Change loads the rules for editing; the person can then remove a wrong row', async () => {
    renderIn('en', builder());
    await askForDraft();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByText('Loaded: change the rows below, then save')).toBeTruthy();
    expect(conditions()).toBe(3);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[2]!);
    expect(conditions()).toBe(2);
    expect(saved()).toBe(false);
  });

  it('Dismiss leaves the builder untouched', async () => {
    renderIn('en', builder());
    await askForDraft();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(draft.explanation)).toBeNull();
    expect(conditions()).toBe(1);
  });

  it('shows the API’s refusal (e.g. the AI budget) and asks for words first', async () => {
    renderIn('en', builder());
    fireEvent.click(screen.getByRole('button', { name: 'Draft with AI' }));
    expect(await screen.findByText('Describe the audience first.')).toBeTruthy();
    draftAnswer = answer(429, { error: { code: 'ai_budget_reached', message: 'This month’s AI budget is used up.', fields: [] } });
    fireEvent.change(screen.getByLabelText('Who should be in this segment?'), { target: { value: 'Dubai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft with AI' }));
    expect(await screen.findByText('This month’s AI budget is used up.')).toBeTruthy();
  });

  it('is prefilled from WHIN AI’s “Make a segment of…”, hidden without agents:use, in Arabic and Hindi', async () => {
    const { unmount } = renderIn('en', builder({ prefill: { describe: 'Hindi speakers with WhatsApp consent' } }));
    expect((screen.getByLabelText('Who should be in this segment?') as HTMLTextAreaElement).value).toBe('Hindi speakers with WhatsApp consent');
    unmount();
    const hidden = renderIn('en', builder({ canDraft: false }));
    expect(screen.queryByText('Describe your audience')).toBeNull();
    hidden.unmount();
    const ar = renderIn('ar', builder());
    expect(screen.getByText('صف جمهورك')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'صياغة بالذكاء الاصطناعي' })).toBeTruthy();
    ar.unmount();
    renderIn('hi', builder());
    expect(screen.getByText('अपनी ऑडियंस बताइए')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'AI से ड्राफ़्ट बनाएँ' })).toBeTruthy();
  });
});
