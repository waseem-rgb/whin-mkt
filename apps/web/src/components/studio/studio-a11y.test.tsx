// @vitest-environment jsdom
// M23-10: the Accessibility card (Pass / Warn / Fail with reasons and one-click fixes) and the alt
// text AI suggestion (Accept, Change, Dismiss with Undo) — English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { A11yReport, MediaDetail } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { A11yCard, AltTextCard } from './a11y-card';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const report: A11yReport = {
  status: 'fail',
  results: [
    { check: 'readability', status: 'fail', code: 'hard_to_read', params: { score: 21.5, target: 60, long: 2 }, fix: 'shorten' },
    { check: 'capitals', status: 'pass', code: 'capitals_ok' },
    { check: 'link_text', status: 'warn', code: 'vague_link_text', params: { text: 'click here' } },
  ],
};
const media = {
  id: 'm1', brandId: 'b1', brandName: 'Lotus Home', kind: 'image', name: 'Cushion', status: 'ready', provider: 'practice', ai: true, spec: { language: 'en' }, checks: {},
  parentId: null, pieceId: null, assetId: null, width: 1080, height: 1080, durationMs: null, error: null, createdBy: 'Asha', createdAt: '2026-12-11T10:00:00Z', updatedAt: '2026-12-11T10:00:00Z', previewUrl: null,
  alt: { en: 'AI-generated image: A linen cushion.', ar: 'صورة مولّدة بالذكاء الاصطناعي: A linen cushion.', hi: 'एआई से बनी तस्वीर: A linen cushion.' }, altState: 'suggested', altUndoUntil: null, a11y: null,
  can: { edit: true, aiEdit: true, library: true, archive: true, fix: true }, files: [],
} as MediaDetail;

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio accessibility (M23-10)', () => {
  it('lists each check with Pass, Warn or Fail and why; the fix button calls back', async () => {
    const onFix = vi.fn().mockResolvedValue(undefined);
    renderIn('en', <A11yCard report={report} canFix onFix={onFix} />);
    expect(screen.getAllByText('Fail').length).toBe(2);
    expect(screen.getByText('Reading ease 21.5; aim for 60 or more. 2 sentences are over 25 words.')).toBeTruthy();
    expect(screen.getByText('"click here" does not say where it leads. Say what the person gets, e.g. "See the linen range".')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Shorten sentences' }));
    await waitFor(() => expect(onFix).toHaveBeenCalledWith('shorten'));
  });

  it('without content:edit there are no fix buttons (Arabic)', () => {
    renderIn('ar', <A11yCard report={report} canFix={false} />);
    expect(screen.getByText('إمكانية الوصول')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'تقصير الجمل' })).toBeNull();
  });

  it('the alt text suggestion is accepted with Undo', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { ...media, altState: 'accepted' }));
    vi.stubGlobal('fetch', fetchMock);
    const onChange = vi.fn();
    renderIn('en', <AltTextCard media={media} onChange={onChange} />);
    expect(screen.getByText('AI-generated image: A linen cushion.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ action: 'accept' });
    expect(await screen.findByText('Alt text accepted.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('Change shows one field per language and saves them', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { ...media, altState: 'edited' }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AltTextCard media={{ ...media, altState: 'accepted' }} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Alt text in English'), { target: { value: 'A grey cushion' } });
    expect(screen.getByLabelText('Alt text in العربية')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save alt text' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ action: 'edit', alt: { en: 'A grey cushion' } });
  });
});
