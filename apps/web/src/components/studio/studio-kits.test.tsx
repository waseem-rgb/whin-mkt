// @vitest-environment jsdom
// M23-11: the Campaign kit tab — Make campaign kit with the brief, what is short when the up-front
// checks refuse, and each item's status, checks, score and Retry (English and Hindi).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Kit, StudioOverview } from '@/lib/studio';
import { WhinUiProviders } from '../whin-ui-providers';
import { KitsTab } from './kits-tab';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/content/studio' }));

const renderIn = (locale: Locale, children: ReactNode) =>
  render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview: StudioOverview = { brands: [{ id: 'b1', name: 'Lotus Home', defaultLanguage: 'en' }], kinds: ['ad_copy'], languages: ['en'], callsToAction: ['shop_now'], limits: {}, can: { view: true, write: true, edit: true } } as unknown as StudioOverview;
const kit: Kit = {
  id: 'k1', brandId: 'b1', brandName: 'Lotus Home', name: 'Winter linen', language: 'en', brief: { goal: 'Launch', audience: '', offer: '20% off', keyPoints: '' }, status: 'partial', estimate: '0.0600',
  startedAt: '2026-12-11T10:00:00Z', finishedAt: '2026-12-11T10:00:12Z', elapsedMs: 12400, deadlineMs: 60000, createdBy: 'Asha', can: { retry: true },
  items: [
    { key: 'email', status: 'ready', result: { templateId: 't1', brand: 'pass', a11y: 'warn', score: { rate: 0.084, percentile: 70 } }, error: null, attempts: 1, startedAt: null, finishedAt: null },
    { key: 'hero', status: 'failed', result: {}, error: 'The image could not be made.', attempts: 1, startedAt: null, finishedAt: null },
    { key: 'reel', status: 'timed_out', result: { mediaId: 'v1' }, error: null, attempts: 1, startedAt: null, finishedAt: null },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('Content Studio campaign kit (M23-11)', () => {
  it('makes a kit from the brief and shows each item with its status, checks, score and Retry', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(201, kit)).mockResolvedValueOnce(answer(200, { ...kit, items: kit.items.map((item) => (item.key === 'hero' ? { ...item, status: 'queued', error: null } : item)) }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <KitsTab overview={overview} items={[]} canMake timeZone="UTC" />);
    expect(screen.getByText('No campaign kits yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make campaign kit' }));
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: 'Launch the winter linen range' } });
    fireEvent.change(screen.getByLabelText('Offer'), { target: { value: '20% off' } });
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Make campaign kit' }).at(-1)!);
    await waitFor(() => expect(screen.getByText('Made in 12.4 s · ' , { exact: false })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ brandId: 'b1', language: 'en', brief: { goal: 'Launch the winter linen range', offer: '20% off' } });
    expect(screen.getAllByText('1 of 3 ready').length).toBeGreaterThan(0);
    expect(screen.getByText('Brand check: Pass')).toBeTruthy();
    expect(screen.getByText('Accessibility: Warn')).toBeTruthy();
    expect(screen.getByText('Predicted click rate 8.4% (better than 70% of past sends).')).toBeTruthy();
    expect(screen.getByText('The image could not be made.')).toBeTruthy();
    expect(screen.getByText('Timed out')).toBeTruthy();
    const retries = screen.getAllByRole('button', { name: 'Retry' });
    expect(retries).toHaveLength(2);
    fireEvent.click(retries[0]!);
    await waitFor(() => expect(fetchMock.mock.calls[1]![0]).toContain('/v1/studio/kits/k1/items/hero/retry'));
  });

  it('says what is short when the up-front checks refuse (Hindi)', async () => {
    const refused = { error: { code: 'studio_kit_short', message: 'x', details: { short: [{ check: 'daily_actions', need: 5 }, { check: 'budget', need: '1.2000', have: '0.5000' }] } } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer(409, refused)));
    renderIn('hi', <KitsTab overview={overview} items={[]} canMake timeZone="UTC" />);
    fireEvent.click(screen.getByRole('button', { name: 'कैंपेन किट बनाएँ' }));
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'कैंपेन किट बनाएँ' }).at(-1)!);
    await waitFor(() => expect(screen.getByText('कंटेंट एजेंट की रोज़ की कार्रवाई सीमा में आज 5 और ड्राफ़्ट की जगह नहीं है।')).toBeTruthy());
    expect(screen.getByText('इस महीने के एआई बजट में 0.5000 बचा है; किट को लगभग 1.2000 चाहिए।')).toBeTruthy();
  });

  it('without the right to make kits there is no Make button', () => {
    renderIn('en', <KitsTab overview={overview} items={[]} canMake={false} timeZone="UTC" />);
    expect(screen.queryByRole('button', { name: 'Make campaign kit' })).toBeNull();
  });
});
