// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { BrandVoice, type BrandVoiceAnswer } from './brand-voice';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/brand-voice' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tone = { formality: 'neutral', emoji: false, sentenceLength: 'short' } as const;
const effective = {
  guide: { description: 'Warm and plain.', do: ['Say you'], dont: [], examples: [] },
  tone: { en: tone, ar: { ...tone, dialect: 'msa' as const }, hi: { ...tone, script: 'devanagari' as const } },
  banned: [{ text: 'cheap', match: 'exact' as const, language: 'all' as const }],
  claims: { noAbsoluteClaims: true, totalPrices: true, proven: [] },
};
const data = (canEdit: boolean): BrandVoiceAnswer => ({
  country: 'IN',
  canEdit,
  canPreview: true,
  company: { voice: { ...effective }, effective, catalogueCount: 0 },
  brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en', voice: null, effective, catalogueCount: 2 }],
});

describe('Settings → Brand voice (M02-06)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith('/catalogue') ? reply(200, { items: [] }) : reply(200, data(true))));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Company default', 'Voice guide', 'Tone per language', 'Gulf Arabic'],
    ['ar', 'الإعداد الافتراضي للشركة', 'دليل الصوت', 'النبرة لكل لغة', 'اللهجة الخليجية'],
    ['hi', 'कंपनी डिफ़ॉल्ट', 'वॉइस गाइड', 'हर भाषा का टोन', 'खाड़ी अरबी'],
  ] as const)('shows the company default and brand tabs with every section (%s)', (locale, company, guide, toneTitle, gulf) => {
    renderIn(locale, <BrandVoice initial={data(true)} />);
    expect(screen.getByRole('tab', { name: company })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Lotus Home' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: guide })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: toneTitle })).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: gulf }).length).toBe(1);
  });

  it('saves the company default with banned words (a * makes a pattern)', async () => {
    renderIn('en', <BrandVoice initial={data(true)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a word' }));
    const words = screen.getAllByLabelText('Word or phrase');
    fireEvent.change(words[1]!, { target: { value: 'crazy deal*' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save brand voice' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/v1/brand-voice/company' && init?.method === 'PUT')).toBe(true));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(put[1].body).banned).toEqual([{ text: 'cheap', match: 'exact', language: 'all' }, { text: 'crazy deal*', match: 'pattern', language: 'all' }]);
  });

  it('a brand uses the company default until unticked; read only without brand:voice', () => {
    renderIn('en', <BrandVoice initial={data(false)} />);
    expect(screen.queryByRole('button', { name: 'Save brand voice' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Lotus Home' }));
    expect(screen.getAllByLabelText('Use the company default')[0]).toBeChecked();
    expect(screen.getByText(/The company's apply too: cheap/)).toBeInTheDocument();
  });

  it('preview: shows the problems of the sample and the rewrite as an AI chip', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/preview')
        ? reply(200, { runId: 'r1', original: { text: 'x', violations: [{ code: 'banned_word', severity: 'block', term: 'cheap' }] }, rewrite: { text: 'Comfortable sofas.', violations: [], notes: ['Took out "cheap".'], confidence: '0.90' } })
        : reply(200, { items: [] }),
    );
    renderIn('en', <BrandVoice initial={data(true)} />);
    fireEvent.change(screen.getByLabelText('Sample text'), { target: { value: 'Cheap sofas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite with AI' }));
    expect(await screen.findByText('Comfortable sofas.')).toBeInTheDocument();
    expect(screen.getByText('Banned word: "cheap"')).toBeInTheDocument();
    expect(screen.getByText('No problems found')).toBeInTheDocument();
    expect(screen.getByText('High confidence', { exact: false })).toBeInTheDocument();
  });
});
