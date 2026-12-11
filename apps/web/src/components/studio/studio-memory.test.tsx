// @vitest-environment jsdom
// M23-08: the Best content tab — when it was refreshed, the best performers with their figures,
// Leave out, Refresh now, "no sends yet" — and "Inspired by" on a piece (English and Hindi).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { MemoryItem, MemoryView, PieceDetail, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { BestContentTab } from './best-content-tab';
import { PieceEditor } from './piece-editor';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const item = (id: string, name: string, extra: Partial<MemoryItem> = {}): MemoryItem => ({ id, brandId: 'b1', brandName: 'Lotus Home', source: 'email', sourceId: `s-${id}`, channel: 'email', language: 'en', name, recipients: 60, clicks: 30, clickRate: 0.5, sentAt: '2026-12-01T10:00:00Z', small: false, best: false, excluded: false, excludedBy: null, excludedAt: null, ...extra });
const best = item('m1', 'Linen cushions', { best: true });
const view: MemoryView = { refreshedAt: '2026-12-11T04:00:00Z', refreshedBy: 'job', sends: 2, minRecipients: 50, best: [best], items: [best, item('m2', 'Small list', { recipients: 40, small: true })], can: { edit: true } };

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio best content (M23-08)', () => {
  it('lists the best performers with their figures; Leave out calls the API', async () => {
    const left = { ...view, best: [], items: [{ ...best, excluded: true, best: false }, view.items[1]!] };
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(200, left));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <BestContentTab view={view} timeZone="UTC" />);
    expect(screen.getAllByText('Linen cushions').length).toBeGreaterThan(0);
    expect(screen.getAllByText('50.0%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Too few people').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave out' })[0]!);
    await waitFor(() => expect(screen.getAllByText('Left out').length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls[0]![0]).toContain('/v1/studio/memory/m1/exclude');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ excluded: true });
  });

  it('with no sends it says so (Hindi)', () => {
    renderIn('hi', <BestContentTab view={{ ...view, sends: 0, best: [], items: [] }} timeZone="UTC" />);
    expect(screen.getByText('अभी कुछ नहीं भेजा गया')).toBeTruthy();
  });

  it('a piece shows what it was inspired by', () => {
    const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['ad_copy'], languages: ['en'], callsToAction: ['shop_now'], limits: {}, can: { view: true, write: true, edit: true } };
    const piece = {
      id: 'p1', brandId: 'b1', brandName: 'Lotus Home', kind: 'ad_copy', language: 'en', direction: 'ltr', name: 'New season', status: 'draft', version: 1,
      body: { headlines: ['A', 'B', 'C'], primaryText: 'x', description: 'y', cta: 'shop_now' },
      checks: { problems: [], violations: [], languageOk: true, blocking: 0, warnings: 0 },
      ai: { agent: 'content', runId: 'r1', confidence: '0.86', reasons: [], review: 'accepted', inspiredBy: [{ id: 'm1', name: 'Linen cushions', channel: 'email', language: 'en', recipients: 60, clickRate: 0.5 }] },
      source: null, createdBy: 'Asha', createdAt: '2026-12-10T10:00:00Z', updatedBy: 'Asha', updatedAt: '2026-12-10T10:00:00Z',
      can: { edit: true, ready: true, archive: true, restore: false, decideAi: true },
      versions: [{ version: 1, madeBy: 'ai', by: 'Asha', at: '2026-12-10T10:00:00Z', blocking: 0 }],
    } as unknown as PieceDetail;
    renderIn('en', <PieceEditor piece={piece} overview={overview} timeZone="UTC" />);
    expect(screen.getByText('Inspired by')).toBeTruthy();
    expect(screen.getByText('Linen cushions · Email · sent to 60 · 50.0% clicked')).toBeTruthy();
  });
});
