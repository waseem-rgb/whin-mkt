// @vitest-environment jsdom
// M23-02: the Products tab — the product list with its sources, "no store connected", ticking
// products and writing a batch (Written / Not written with reasons), and a product description
// showing only its parts and the product it was written for. English and Hindi.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { PieceDetail, ProductsView, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { PieceEditor } from './piece-editor';
import { ProductsTab } from './products-tab';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['ad_copy'], languages: ['en', 'ar', 'hi'], callsToAction: [], limits: {}, can: { view: true, write: true, edit: true } };
const clean = { problems: [], violations: [], languageOk: true, blocking: 0, warnings: 0 };
const products: ProductsView = {
  brandId: 'b1',
  catalogue: [{ key: 'catalogue:1', source: 'catalogue', name: 'Linen cushion', description: 'Sage', category: 'Cushions', price: '1299.00', currency: 'INR', store: null, orders: null }],
  store: [],
  stores: [],
  storeConnected: false,
};

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio products (M23-02)', () => {
  it('lists the products, says how to connect a store, writes a batch and shows each result', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer(200, products))
      .mockResolvedValueOnce(
        answer(200, {
          written: 1,
          notWritten: 1,
          items: [
            { key: 'catalogue:1', name: 'Linen cushion', source: 'catalogue', store: null, status: 'created', pieceId: 'p1', version: 1, runId: 'r1', confidence: '0.86', checks: clean },
            { key: 'store:2', name: 'Bamboo mat', source: 'store', store: 'Shopify', status: 'failed', runId: 'r2', reasons: [{ code: 'fact_not_given', term: '999' }] },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <ProductsTab overview={overview} grouping="IN" />);
    expect((await screen.findAllByText('Linen cushion')).length).toBeGreaterThan(0);
    expect(screen.getByText('No store connected.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Connect a store' }).getAttribute('href')).toBe('/settings/connectors');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Long description (up to 1,500 characters)' }));
    fireEvent.click(screen.getAllByRole('checkbox', { name: /Linen cushion/ })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Write descriptions' }));
    expect(await screen.findByText('Not written')).toBeTruthy();
    expect(screen.getByText('States a number that is not in the product\'s facts: 999')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/content/studio/pieces/p1');
    const sent = JSON.parse(fetchMock.mock.calls[1]![1].body as string);
    expect(sent).toEqual({ brandId: 'b1', language: 'en', parts: ['seoTitle', 'short', 'bullets'], products: ['catalogue:1'] });
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();
  });

  it('a product description shows only its parts and the product it was written for (Hindi interface)', async () => {
    const piece: PieceDetail = {
      id: 'p1',
      brandId: 'b1',
      brandName: 'Lotus Home',
      kind: 'product_description',
      language: 'en',
      direction: 'ltr',
      name: 'Linen cushion',
      status: 'draft',
      version: 1,
      body: { seoTitle: '', short: 'Soft linen.', long: '', bullets: ['Pure linen', 'Hidden zip', 'Washable'], parts: ['short', 'bullets'] },
      checks: clean,
      ai: null,
      source: { product: { key: 'store:2', source: 'store', name: 'Bamboo mat', store: 'Shopify' } },
      createdBy: 'Asha',
      createdAt: '2026-12-10T10:00:00Z',
      updatedBy: 'Asha',
      updatedAt: '2026-12-10T10:00:00Z',
      can: { edit: true, ready: true, archive: true, restore: false, decideAi: false },
      versions: [{ version: 1, madeBy: 'ai', by: 'Asha', at: '2026-12-10T10:00:00Z', blocking: 0 }],
    };
    renderIn('hi', <PieceEditor piece={piece} overview={overview} timeZone="Asia/Kolkata" />);
    expect(screen.getByDisplayValue('Soft linen.')).toBeTruthy();
    expect(screen.queryByLabelText('SEO शीर्षक')).toBeNull();
    expect(screen.queryByLabelText('लंबा विवरण')).toBeNull();
    expect(screen.getByDisplayValue('Hidden zip')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Bamboo mat')).toBeTruthy());
    expect(within(document.body).getByText('Shopify')).toBeTruthy();
  });
});
