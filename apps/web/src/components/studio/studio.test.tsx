// @vitest-environment jsdom
// M23 Content Studio: the pieces list, "Write with AI" (a draft opens; a failed draft shows its
// reasons) and the piece editor (fields in the piece's language, checks, the AI chip, Mark ready)
// in English and Arabic.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Piece, PieceDetail, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { PieceEditor } from './piece-editor';
import { PiecesTab } from './pieces-tab';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

export function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
export const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const overview: StudioOverview = {
  brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }],
  kinds: ['ad_copy', 'blog_post', 'landing_page', 'video_script'],
  languages: ['en', 'ar', 'hi'],
  callsToAction: ['shop_now', 'learn_more'],
  limits: {},
  can: { view: true, write: true, edit: true },
};
const clean = { problems: [], violations: [], languageOk: true, blocking: 0, warnings: 0 };
const piece: PieceDetail = {
  id: 'p1',
  brandId: 'b1',
  brandName: 'Lotus Home',
  kind: 'ad_copy',
  language: 'ar',
  direction: 'rtl',
  name: 'موسم جديد',
  status: 'draft',
  version: 1,
  body: { headlines: ['موسم جديد وصل', 'اختيارات جديدة', 'راحة لكل غرفة'], primaryText: 'وصلت تشكيلة الموسم الجديد.', description: 'اكتشف الجديد.', cta: 'shop_now' },
  checks: clean,
  ai: { agent: 'content', runId: 'r1', confidence: '0.86', reasons: ['جمل قصيرة'], review: 'proposed' },
  source: null,
  createdBy: 'Asha',
  createdAt: '2026-12-10T10:00:00Z',
  updatedBy: 'Asha',
  updatedAt: '2026-12-10T10:00:00Z',
  can: { edit: true, ready: true, archive: true, restore: false, decideAi: true },
  versions: [{ version: 1, madeBy: 'ai', by: 'Asha', at: '2026-12-10T10:00:00Z', blocking: 0 }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe('Content Studio pieces (M23-01)', () => {
  it('lists pieces and writes a draft with AI, then opens it', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { status: 'created', pieceId: 'p9', runId: 'r9', name: 'X', confidence: '0.86', checks: clean }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PiecesTab overview={overview} pieces={[piece as Piece]} query={{}} timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText('موسم جديد').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Write with AI' }));
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: 'Season sale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/content/studio/pieces/p9'));
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(sent).toMatchObject({ brandId: 'b1', kind: 'ad_copy', language: 'en', brief: { goal: 'Season sale' } });
  });

  it('a failed draft shows why nothing was saved', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer(200, { status: 'failed', runId: 'r1', reasons: [{ code: 'unsupported_claim', term: 'guaranteed' }] })));
    renderIn('en', <PiecesTab overview={overview} pieces={[]} query={{}} timeZone="UTC" />);
    expect(screen.getByText('No pieces yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Write with AI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    expect(await screen.findByText('Makes a claim the brand has not proven: guaranteed')).toBeTruthy();
  });

  it('the editor shows the fields in the piece\'s language and direction, the checks and the AI chip; Arabic interface', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, { ...piece, ai: { ...piece.ai, review: 'accepted' } })).mockResolvedValueOnce(answer(200, { ...piece, ai: { ...piece.ai, review: 'accepted' } }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <PieceEditor piece={piece} overview={overview} timeZone="Asia/Dubai" />);
    const field = screen.getByDisplayValue('وصلت تشكيلة الموسم الجديد.');
    expect(field.getAttribute('dir')).toBe('rtl');
    expect(field.getAttribute('lang')).toBe('ar');
    expect(screen.getByText('ناجح')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'احتفظ بالمسودة' }));
    await waitFor(() => expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/studio/pieces/p1/ai'));
  });

  it('blocked checks are listed and Save is needed before Mark ready', () => {
    const blocked = { ...piece, language: 'en', direction: 'ltr' as const, body: { ...piece.body, description: 'Guaranteed' }, checks: { ...clean, violations: [{ code: 'unsupported_claim', severity: 'block' as const, term: 'guaranteed' }], blocking: 1 } };
    renderIn('en', <PieceEditor piece={blocked} overview={overview} timeZone="UTC" />);
    expect(screen.getByText('Needs fixing')).toBeTruthy();
    expect(screen.getByText('Makes a claim the brand has not proven: guaranteed')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('Guaranteed'), { target: { value: 'Fresh' } });
    expect((screen.getByRole('button', { name: 'Mark ready' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('You have changes that are not saved.')).toBeTruthy();
  });
});
