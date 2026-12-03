// @vitest-environment jsdom
// M11-04 / M11-05 screens: Pages (numbers by page, source and campaign; campaign filter; export;
// goal events for content:edit only), Live (polls every 15 seconds) and SEO (issues with plain
// fixes, severity filter, "Check now", the AI chip for our own landing pages; read only for Viewer).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { LiveAnswer, PagesReport, SeoAnswer, SitesAnswer } from '@/lib/tracking';
import { WhinUiProviders } from '../whin-ui-providers';
import { LivePanel } from './live-panel';
import { PagesPanel } from './pages-panel';
import { SeoPanel } from './seo-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/website' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const BRAND = { id: 'b1000000-0000-4000-8000-000000000001', name: 'Lotus Home' };
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const SITES: SitesAnswer = {
  items: [{ brand: BRAND, siteKey: 'st_lotushome_site_0001', snippet: null, allowedDomains: ['www.lotus-home.example'], pageDomains: [], status: 'installed', lastSeenAt: null, lastSeenHost: null, check: null, views30: 10, banner: null, canEdit: true }],
  rules: { consentRequired: true, anonymousCount: true, retentionDays: 180, consentProofDays: 1095, eventFields: [] },
  origin: 'http://localhost:3220',
};
const counts = (views: number, goals = 0, forms = 0) => ({ views, visitors: views, visits: views, goals, forms, conversions: goals + forms, goalRate: views ? (goals * 100) / views : null });
const REPORT = (canEditGoals: boolean, campaign: string | null = null): PagesReport => ({
  brand: BRAND,
  from: '2026-11-05',
  to: '2026-12-04',
  timeZone: 'Asia/Kolkata',
  campaign,
  goalEvents: ['newsletter_signup'],
  goalEventsSaved: false,
  canEditGoals,
  totals: { ...counts(40, 4, 3), entries: 40, allViews: campaign ? null : 120 },
  pages: [
    { path: '/diwali', entries: 12, ...counts(20, 2, 3) },
    { path: null, entries: 0, ...counts(0, 0, 1) },
  ],
  sources: [{ source: 'direct', ...counts(5) }, { source: 'instagram', ...counts(8, 1) }],
  campaigns: [
    { key: DIWALI, campaignId: DIWALI, name: 'Diwali offer', utmCampaign: null, linkClicks: 66, ...counts(15, 2, 3) },
    { key: 'utm:spring', campaignId: null, name: null, utmCampaign: 'spring', linkClicks: 0, ...counts(2) },
    { key: null, campaignId: null, name: null, utmCampaign: null, linkClicks: 0, ...counts(23) },
  ],
  days: [],
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Website & UTM › Pages (M11-04)', () => {
  it('shows pages, sources and campaigns with conversions; filters by campaign; Viewer cannot change goal events', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(String(url));
        if (String(url).includes('/goals')) return json({ brand: BRAND, goalEvents: ['newsletter_signup'], saved: false, defaults: [], seen: ['add_to_cart'], canEdit: false });
        return json(REPORT(false, String(url).includes('campaign=') ? DIWALI : null));
      }),
    );
    renderIn('en', <PagesPanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} grouping="indian" />);
    expect((await screen.findAllByText('/diwali')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Page not known').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Diwali offer').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tag “spring” (no campaign)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No campaign').length).toBeGreaterThan(0);
    expect(screen.getByText(/All page views in these days, with and without consent: 120/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save goal events' })).toBeNull();
    expect(await screen.findByText(/Events seen in the last 90 days: add_to_cart/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Campaign'), { target: { value: DIWALI } });
    await waitFor(() => expect(calls.some((url) => url.includes(`campaign=${DIWALI}`))).toBe(true));
    expect(await screen.findByText('Only visits that started from this campaign, and its form answers.', { exact: false })).toBeTruthy();
  });

  it('content:edit saves goal events; a wrong name shows the field message', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/goals') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { goalEvents: string[] };
        if (body.goalEvents.includes('Bad')) return json({ error: { code: 'validation_failed', message: 'Some fields need attention.', fields: [{ field: 'goalEvents.0', code: 'tracking_event_name_invalid', message: 'Use an event name such as newsletter_signup' }] } }, 400);
        return json({ brand: BRAND, goalEvents: body.goalEvents, saved: true, defaults: [], seen: [], canEdit: true });
      }
      if (String(url).includes('/goals')) return json({ brand: BRAND, goalEvents: ['newsletter_signup'], saved: false, defaults: [], seen: [], canEdit: true });
      return json(REPORT(true));
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PagesPanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} grouping="indian" />);
    const field = await screen.findByLabelText('Event names');
    fireEvent.change(field, { target: { value: 'Bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal events' }));
    expect(await screen.findByText('Use an event name such as newsletter_signup')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'booking, newsletter_signup' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal events' }));
    expect(await screen.findByText('Goal events saved.')).toBeTruthy();
    const put = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1)!;
    expect(JSON.parse(String(put[1]!.body))).toEqual({ goalEvents: ['booking', 'newsletter_signup'] });
  });

  it('Arabic: the page reads right to left with the paths left to right', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/goals') ? json({ brand: BRAND, goalEvents: [], saved: false, defaults: [], seen: [], canEdit: false }) : json(REPORT(false)))));
    renderIn('ar', <PagesPanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} grouping="international" />);
    const path = (await screen.findAllByText('/diwali'))[0]!;
    expect(path.getAttribute('dir')).toBe('ltr');
    expect(screen.getAllByText('أهم الصفحات').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'تصدير CSV' })).toBeTruthy();
  });
});

describe('Website & UTM › Live (M11-04)', () => {
  it('asks again every 15 seconds and shows the last 30 minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const live = (views: number): LiveAnswer => ({
      brand: BRAND,
      at: '2026-12-04T09:30:00.000Z',
      minutes: 30,
      activeNow: 2,
      views,
      visitors: 2,
      goals: 1,
      forms: 1,
      perMinute: Array.from({ length: 30 }, (_, index) => (index === 29 ? views : 0)),
      pages: [{ path: '/diwali', views, visitors: 2 }],
      sources: [{ source: 'direct', views }],
      recent: [{ kind: 'event', name: 'newsletter_signup', path: '/diwali', source: null, goal: true, at: '2026-12-04T09:29:00.000Z' }],
    });
    let n = 0;
    const fetchMock = vi.fn(async () => json(live(++n * 3)));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <LivePanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} timeZone="Asia/Kolkata" grouping="indian" />);
    expect(await screen.findByText('Goal reached: newsletter_signup')).toBeTruthy();
    expect(screen.getByText('On the site now')).toBeTruthy();
    expect(screen.getByText('Form answers in the last 30 minutes: 1.')).toBeTruthy();
    const before = fetchMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(fetchMock.mock.calls.length).toBe(before + 1);
  });
});

const SEO = (canCheck: boolean): SeoAnswer => ({
  brand: BRAND,
  hosts: ['www.lotus-home.example'],
  hostedPages: 1,
  canCheck,
  canSuggest: canCheck,
  check: { id: 'c1', hosts: ['www.lotus-home.example'], pages: 2, high: 1, medium: 0, low: 1, by: 'Arjun Mehta', checkedAt: '2026-12-03T09:00:00.000Z' },
  pages: [
    {
      id: 's1',
      source: 'hosted',
      pageId: 'p1000000-0000-4000-8000-000000000001',
      pageName: 'Diwali gift guide',
      editable: true,
      url: 'http://localhost:3220/p/lotus-home/diwali-gift-guide',
      statusCode: 200,
      title: 'Diwali gift guide | Lotus Home',
      description: 'Hand-picked gifts.',
      h1: 'Diwali gifts',
      h1Count: 1,
      weightKb: 300,
      loadSeconds: 1.9,
      images: 2,
      imagesWithoutAlt: 0,
      links: 3,
      brokenLinks: 0,
      issues: [{ code: 'description_short', severity: 'low', params: { length: 18, min: 70, max: 160 } }],
    },
    {
      id: 's2',
      source: 'site',
      pageId: null,
      pageName: null,
      editable: false,
      url: 'https://www.lotus-home.example/diwali',
      statusCode: 200,
      title: 'Diwali | Lotus Home',
      description: null,
      h1: 'Diwali collection',
      h1Count: 2,
      weightKb: 200,
      loadSeconds: 1.2,
      images: 1,
      imagesWithoutAlt: 0,
      links: 4,
      brokenLinks: 1,
      issues: [{ code: 'link_broken_internal', severity: 'high', params: { count: 1, links: 'https://www.lotus-home.example/diwali/old-offers' } }],
    },
  ],
});

describe('Website & UTM › SEO (M11-05)', () => {
  it('lists issues with plain fixes; filters by severity; Viewer has no Check or AI buttons', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(SEO(false))));
    renderIn('en', <SeoPanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} timeZone="Asia/Kolkata" grouping="indian" />);
    expect(await screen.findByText('The meta description is short (18 characters).')).toBeTruthy();
    expect(screen.getByText('Make it 70–160 characters, specific to this page.')).toBeTruthy();
    expect(screen.getByText('1 link(s) to pages of this site do not work.')).toBeTruthy();
    expect(screen.getByText('https://www.lotus-home.example/diwali/old-offers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suggest title and description with AI' })).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'High' }));
    await waitFor(() => expect(screen.queryByText('The meta description is short (18 characters).')).toBeNull());
    expect(screen.getByText('1 link(s) to pages of this site do not work.')).toBeTruthy();
  });

  it('"Check again", then the AI chip: suggest and accept into the page draft', async () => {
    const proposed = { title: 'Diwali gifts for every budget | Lotus Home', description: 'Hand-picked Diwali gifts for every budget, with free gift wrapping. Shop online with Lotus Home.' };
    const suggestion = { id: 'g1', agentName: 'Content agent', proposed, confidence: '0.78', reasons: [{ code: 'page_text' }, { code: 'flagged' }], status: 'proposed', finalValue: null, undoSecondsLeft: 0 };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/check')) return json(SEO(true));
      if (path.includes('/v1/ai/suggestions?')) return json({ items: [] });
      if (path.endsWith('/suggest')) return json(suggestion);
      if (path.endsWith('/accept')) return json({ ...suggestion, status: 'accepted', finalValue: proposed, undoSecondsLeft: 30 });
      void init;
      return json(SEO(true));
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <SeoPanel sites={SITES} brandId={BRAND.id} onBrand={() => undefined} timeZone="Asia/Kolkata" grouping="indian" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Checked 2 pages.')).toBeTruthy();
    // Only our own landing page offers the AI chip.
    const buttons = screen.getAllByRole('button', { name: 'Suggest title and description with AI' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    const chip = await screen.findByRole('region', { name: 'Title and description · Content agent' });
    expect(within(chip).getByText(proposed.title)).toBeTruthy();
    fireEvent.click(within(chip).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Saved in the page draft.')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/ai/suggestions/g1/accept'))).toBe(true);
    expect(await screen.findByText(/Publish the page to show the new title/)).toBeTruthy();
  });
});
