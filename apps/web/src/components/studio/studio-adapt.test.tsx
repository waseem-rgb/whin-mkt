// @vitest-environment jsdom
// M23-07: a piece in Tamil reads in its own language (lang, direction), shows where it was adapted
// from with the adaptation notes, and "Adapt to another language" lists every content language by
// its own name and opens the new piece.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { PieceDetail, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { PieceEditor } from './piece-editor';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = {
  brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }],
  kinds: ['ad_copy'],
  languages: ['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'],
  callsToAction: ['shop_now'],
  limits: {},
  can: { view: true, write: true, edit: true },
};
const tamil: PieceDetail = {
  id: 'p2',
  brandId: 'b1',
  brandName: 'Lotus Home',
  kind: 'ad_copy',
  language: 'ta',
  direction: 'ltr',
  name: 'புதிய பருவம்',
  status: 'draft',
  version: 1,
  body: { headlines: ['புதிய பருவம் வந்துவிட்டது', 'புதிய தேர்வுகள்', 'சுகம்'], primaryText: 'புதிய பருவத் தொகுப்பு வந்துவிட்டது.', description: '', cta: 'shop_now' },
  checks: { problems: [], violations: [], languageOk: true, blocking: 0, warnings: 0 },
  ai: null,
  source: { adaptedFrom: { id: 'p1', name: 'New season', language: 'en' }, notes: ['English → Tamil (tamil script)', 'Greeting: வணக்கம்'] },
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
  updatedBy: 'Asha',
  updatedAt: '2026-12-10T10:00:00Z',
  can: { edit: true, ready: true, archive: true, restore: false, decideAi: false },
  versions: [{ version: 1, madeBy: 'ai', by: 'Asha', at: '2026-12-10T10:00:00Z', blocking: 0 }],
} as unknown as PieceDetail;

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Content Studio languages (M23-07)', () => {
  it('a Tamil piece: its language, where it was adapted from and the notes; Adapt opens the new piece', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { status: 'created', pieceId: 'p3', runId: 'r3', name: 'x', confidence: '0.8', checks: tamil.checks }));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = renderIn('en', <PieceEditor piece={tamil} overview={overview} timeZone="UTC" />);
    expect(container.querySelector('bdi[lang="ta"]')?.textContent).toBe('தமிழ்');
    expect(screen.getByRole('link', { name: /New season/ }).getAttribute('href')).toBe('/content/studio/pieces/p1');
    expect(screen.getByText('Adaptation notes')).toBeTruthy();
    expect(screen.getByText('Greeting: வணக்கம்')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Adapt to another language' }));
    const select = screen.getByLabelText('Language') as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual(['English', 'العربية', 'हिन्दी', 'తెలుగు', 'বাংলা', 'मराठी', 'ગુજરાતી', 'ಕನ್ನಡ', 'മലയാളം']);
    fireEvent.change(select, { target: { value: 'ml' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Adapt to another language' }).at(-1)!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/studio/pieces/p3'));
    expect(fetchMock.mock.calls[0]![0]).toContain('/v1/studio/pieces/p2/adapt');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ language: 'ml' });
  });
});
