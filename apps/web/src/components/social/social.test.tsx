// @vitest-environment jsdom
// M12-01 / M12-02 screens: accounts with their states and the connect flow (to our own mock page),
// posting access, the composer (per-network counts, own versions, best time, approval), the
// read-only result of a published or failed post, the mock consent page and Arabic RTL.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { type AccountsAnswer, type ComposerOptions, finalText, type SocialAccount, type SocialPost, weightedLength, zonedParts, zonedToIso } from '@/lib/social';
import { WhinUiProviders } from '../whin-ui-providers';
import { AccountsPanel } from './accounts-panel';
import { ConnectCallback, MockConsent } from './connect-pages';
import { PostComposer } from './post-composer';

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace, refresh: vi.fn() }), usePathname: () => '/social' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const BRAND = { id: 'b1000000-0000-4000-8000-000000000001', name: 'Lotus Home' };

const account = (change: Partial<SocialAccount> = {}): SocialAccount => ({
  id: '50c10000-0000-4000-8000-110000000001',
  brand: BRAND,
  network: 'instagram',
  mode: 'mock',
  handle: '@lotushome',
  displayName: 'Lotus Home',
  language: 'en',
  status: 'connected',
  state: 'connected',
  statusReason: null,
  tokenExpiresAt: '2027-01-13T10:00:00.000Z',
  refreshes: false,
  lastRefreshedAt: null,
  scopes: ['instagram_basic'],
  postAccess: 'all',
  posters: [],
  canPost: true,
  connectedBy: 'Priya Shah',
  connectedAt: '2026-11-01T10:00:00.000Z',
  sample: true,
  ...change,
});

const accounts = (items: SocialAccount[], canConnect = true): AccountsAnswer => ({
  items,
  brands: [{ id: BRAND.id, name: BRAND.name, language: 'en', people: [] }],
  networks: [
    { network: 'facebook', scopes: ['pages_show_list', 'pages_manage_posts'], refreshes: false },
    { network: 'instagram', scopes: ['instagram_basic', 'instagram_content_publish'], refreshes: false },
    { network: 'linkedin', scopes: ['w_organization_social'], refreshes: false },
    { network: 'x', scopes: ['tweet.write'], refreshes: true },
    { network: 'youtube', scopes: ['youtube.upload'], refreshes: true },
  ],
  warningDays: 7,
  canConnect,
});

const RULES: ComposerOptions['rules'] = {
  facebook: { maxText: 63206, linkWeight: null, maxHashtags: null, maxImages: 10, maxVideos: 1, needsMedia: false, needsVideo: false, imageTypes: ['image/jpeg'], titleMax: null, linksNotClickable: false },
  instagram: { maxText: 2200, linkWeight: null, maxHashtags: 30, maxImages: 10, maxVideos: 1, needsMedia: true, needsVideo: false, imageTypes: ['image/jpeg'], titleMax: null, linksNotClickable: true },
  linkedin: { maxText: 3000, linkWeight: null, maxHashtags: null, maxImages: 9, maxVideos: 1, needsMedia: false, needsVideo: false, imageTypes: ['image/jpeg'], titleMax: null, linksNotClickable: false },
  x: { maxText: 280, linkWeight: 23, maxHashtags: null, maxImages: 4, maxVideos: 1, needsMedia: false, needsVideo: false, imageTypes: ['image/jpeg'], titleMax: null, linksNotClickable: false },
  youtube: { maxText: 5000, linkWeight: null, maxHashtags: 15, maxImages: 0, maxVideos: 1, needsMedia: true, needsVideo: true, imageTypes: [], titleMax: 100, linksNotClickable: false },
  tiktok: { maxText: 2200, linkWeight: null, maxHashtags: null, maxImages: 0, maxVideos: 1, needsMedia: true, needsVideo: true, imageTypes: [], titleMax: null, linksNotClickable: true },
};

const options = (change: Partial<ComposerOptions> = {}): ComposerOptions => ({
  brands: [BRAND],
  brandId: BRAND.id,
  accounts: [
    { id: 'acc-x', network: 'x', handle: '@lotushome', displayName: 'Lotus Home', language: 'en', state: 'connected', canPost: true },
    { id: 'acc-ig', network: 'instagram', handle: '@lotushome', displayName: 'Lotus Home', language: 'en', state: 'connected', canPost: true },
    { id: 'acc-li', network: 'linkedin', handle: 'lotus-home', displayName: 'Lotus Home', language: 'en', state: 'needs_reconnect', canPost: true },
  ],
  campaigns: [{ id: 'ca400000-0000-4000-8000-100000000001', name: 'Diwali offer', status: 'active', startsOn: '2026-10-20', endsOn: '2026-11-15' }],
  assets: [{ id: 'asset-1', name: 'Diwali banner', kind: 'image', contentType: 'image/jpeg', width: 1200, height: 628 }],
  networks: ['facebook', 'instagram', 'linkedin', 'x', 'youtube'],
  rules: RULES,
  ...change,
});

const post = (change: Partial<SocialPost> = {}): SocialPost => ({
  id: 'p1',
  brand: BRAND,
  campaign: { id: 'ca400000-0000-4000-8000-100000000001', name: 'Diwali offer' },
  name: 'Diwali lights reel',
  text: 'Light up your home this Diwali',
  linkUrl: null,
  otherDomainOk: false,
  assetIds: [],
  media: [],
  status: 'published',
  scheduledAt: '2026-11-01T13:30:00.000Z',
  publishedAt: '2026-11-01T13:30:05.000Z',
  version: 1,
  approval: { inboxRequestId: null, submittedBy: 'Arjun Mehta', submittedAt: '2026-10-30T10:00:00.000Z', decidedBy: 'Kavya Iyer', decidedAt: '2026-10-30T12:00:00.000Z', reason: null },
  targets: [
    {
      id: 't1',
      account: { id: 'acc-ig', network: 'instagram', handle: '@lotushome', displayName: 'Lotus Home', language: 'en', state: 'connected' },
      network: 'instagram',
      text: null,
      title: null,
      assetIds: null,
      finalText: 'Light up your home this Diwali',
      length: 30,
      maxLength: 2200,
      media: [],
      shortUrl: null,
      status: 'published',
      attempts: 1,
      nextAttemptAt: null,
      lastError: null,
      externalUrl: 'https://instagram.mock.example/p/abc',
      publishedAt: '2026-11-01T13:30:05.000Z',
      reach: 2400,
      engagement: 180,
      checks: [],
    },
  ],
  createdBy: 'Arjun Mehta',
  createdAt: '2026-10-29T10:00:00.000Z',
  updatedAt: '2026-11-01T13:30:05.000Z',
  sample: true,
  can: { edit: false, submit: false, cancel: false, remove: false, retry: false },
  ...change,
});

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
  replace.mockReset();
});

describe('helpers (M12-02)', () => {
  it('X counts a link as 23; the short link replaces {link} or goes on its own line', () => {
    expect(weightedLength('Sale https://www.lotus-home.example/a/very/long/path/indeed', RULES.x)).toBe(5 + 23);
    expect(weightedLength('दिवाली 🪔', RULES.facebook)).toBe(8);
    expect(finalText('Gifts {link} now', 'https://l.example/l/A')).toBe('Gifts https://l.example/l/A now');
    expect(finalText('Gifts now', 'https://l.example/l/A')).toBe('Gifts now\nhttps://l.example/l/A');
  });

  it('times are typed and shown in the company time zone', () => {
    expect(zonedToIso('2026-12-04', '19:00', 'Asia/Kolkata')).toBe('2026-12-04T13:30:00.000Z');
    expect(zonedToIso('2026-12-04', '19:00', 'Asia/Dubai')).toBe('2026-12-04T15:00:00.000Z');
    expect(zonedParts('2026-12-04T13:30:00.000Z', 'Asia/Kolkata')).toEqual({ date: '2026-12-04', time: '19:00' });
  });
});

describe('Social › Accounts (M12-01)', () => {
  it('shows each account with its state; Connect asks for brand and network and goes to our own consent page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const fetchMock = vi.fn(async () => json({ authorizeUrl: 'http://localhost:3220/social-mock/facebook/authorize?state=s1', network: 'facebook', reconnect: false }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AccountsPanel initial={accounts([account(), account({ id: 'a2', network: 'linkedin', handle: 'lotus-home', status: 'needs_reconnect', state: 'needs_reconnect' }), account({ id: 'a3', network: 'facebook', state: 'expiring' })])} timeZone="Asia/Kolkata" connected={null} />);
    const grid = screen.getByRole('table');
    expect(within(grid).getByText('Needs reconnect')).toBeInTheDocument();
    expect(within(grid).getByText('Access ends soon')).toBeInTheDocument();
    expect(within(grid).getByText('Connected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Network/), { target: { value: 'facebook' } });
    expect(within(dialog).getByText('pages_manage_posts')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue to the network' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('http://localhost:3220/social-mock/facebook/authorize?state=s1'));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/social/accounts/connect');
    expect(JSON.parse(init.body as string)).toEqual({ brandId: BRAND.id, network: 'facebook', language: 'en' });
  });

  it('people without integrations:manage see the accounts but cannot connect', () => {
    renderIn('en', <AccountsPanel initial={accounts([account()], false)} timeZone="UTC" connected={null} />);
    expect(screen.queryByRole('button', { name: 'Connect account' })).toBeNull();
  });

  it('the account sheet saves who may post', async () => {
    const detail = { ...account(), people: [{ id: 'u1', name: 'Arjun Mehta', role: 'marketer' }, { id: 'u2', name: 'Kavya Iyer', role: 'marketing_manager' }], canConnect: true };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => json(url === '/api/v1/social/accounts' ? accounts([account({ postAccess: 'listed' })]) : init?.method === 'PUT' ? { ...detail, postAccess: 'listed' } : detail));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <AccountsPanel initial={accounts([account()])} timeZone="UTC" connected={account().id} />);
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByText('@lotushome');
    fireEvent.change(within(sheet).getByLabelText('Posting'), { target: { value: 'listed' } });
    fireEvent.click(within(sheet).getByLabelText('Arjun Mehta (Marketer)'));
    expect(within(sheet).getByLabelText('Kavya Iyer (Marketing manager)')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe(`/api/v1/social/accounts/${account().id}/access`);
    expect(JSON.parse(put[1]!.body as string)).toEqual({ postAccess: 'listed', posterIds: ['u1'] });
  });
});

describe('the mock consent page and the way back (M12-01)', () => {
  it('shows the scopes and accounts; Allow sends the person back with the redirect from the API', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('/consent')
        ? json({ network: 'instagram', appName: 'WHIN-MKT', scopes: ['instagram_basic', 'instagram_content_publish'], accounts: [{ index: 0, externalId: '1', handle: '@lotushome', displayName: 'Lotus Home' }, { index: 1, externalId: '2', handle: '@lotushome.offers', displayName: 'Lotus Home Offers' }], reconnect: false })
        : json({ redirectUrl: 'http://localhost:3220/social/connect/callback?state=s1&network=instagram&code=c1' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MockConsent network="instagram" state="s1" />);
    expect(await screen.findByText('instagram_content_publish')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is sent to a real network/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/@lotushome.offers/));
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('http://localhost:3220/social/connect/callback?state=s1&network=instagram&code=c1'));
    const post = fetchMock.mock.calls.find(([url]) => String(url).includes('/authorize'))! as unknown as [string, RequestInit];
    expect(JSON.parse(post[1].body as string)).toEqual({ state: 's1', account: 1, allow: true });
  });

  it('the callback hands the code to the API and opens the new account; a refusal is explained', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ id: 'new-account' })));
    renderIn('en', <ConnectCallback state="s1" code="c1" error={null} network="instagram" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/social?tab=accounts&connected=new-account'));
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'social_oauth_denied', message: 'The network was not allowed to connect.', fields: [] } }, 400)));
    renderIn('en', <ConnectCallback state="s2" code={null} error="access_denied" network="instagram" />);
    expect(await screen.findByText('The network was not allowed to connect.')).toBeInTheDocument();
  });
});

describe('the composer (M12-02)', () => {
  it('counts each chosen network against its limit, offers an own version per network and the best time', async () => {
    const fetchMock = vi.fn(async () => json({ timeZone: 'Asia/Kolkata', country: 'IN', historyDays: 90, items: [{ network: 'x', source: 'country_default', basedOn: 0, slots: [{ weekday: 5, time: '12:00', score: null }], next: ['2026-12-04T06:30:00.000Z'] }] }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PostComposer post={null} options={options()} timeZone="Asia/Kolkata" />);
    // Needs reconnect: cannot be chosen.
    expect(screen.getByLabelText('LinkedIn · \u2066lotus-home\u2069 (Needs reconnect)')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('X · \u2066@lotushome\u2069'));
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'a'.repeat(270) } });
    fireEvent.change(screen.getByLabelText(/^Link(?!edIn)/), { target: { value: 'https://www.lotus-home.example/diwali' } });
    // 270 + new line + 23 for the link.
    const count = screen.getByText('X: 294 of 280 characters');
    expect(count).toHaveAttribute('data-over', 'true');
    expect(await screen.findByText(/Usual times in IN/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Use / }));
    expect(screen.getByLabelText('Time')).toHaveValue('12:00');
    // X's own, shorter version.
    fireEvent.click(screen.getByRole('tab', { name: 'X · \u2066@lotushome\u2069' }));
    fireEvent.click(screen.getByLabelText('Write a different text for this network'));
    const own = screen.getAllByLabelText('Text').find((field) => !(field as HTMLTextAreaElement).disabled)! as HTMLTextAreaElement;
    fireEvent.change(own, { target: { value: 'Diwali sale {link}' } });
    expect(screen.getByText('35 of 280 characters')).toBeInTheDocument();
    expect(screen.getByText(/X: 280 characters \(every link counts as 23\)/)).toBeInTheDocument();
  });

  it('Send for approval saves, then submits; field problems show under the fields', async () => {
    const saved = post({ id: 'new1', status: 'draft', can: { edit: true, submit: true, cancel: false, remove: true, retry: false } });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('best-time')) return json({ timeZone: 'Asia/Kolkata', country: 'IN', historyDays: 90, items: [] });
      if (String(url).endsWith('/submit')) return json({ error: { code: 'validation_failed', message: 'Check the highlighted fields.', fields: [{ field: 'scheduledAt', code: 'social_time_required', message: 'Choose when to publish.' }] } }, 400);
      if (init?.method === 'POST') return json(saved, 201);
      return json(saved);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PostComposer post={null} options={options()} timeZone="Asia/Kolkata" campaignId="ca400000-0000-4000-8000-100000000001" />);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Diwali gift guide' } });
    fireEvent.click(screen.getByLabelText('Instagram · \u2066@lotushome\u2069'));
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Gifts for every home' } });
    fireEvent.click(screen.getByLabelText('Diwali banner (photo)'));
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('Choose when to publish.')).toBeInTheDocument();
    const create = fetchMock.mock.calls.find(([url, init]) => url === '/api/v1/social/posts' && init?.method === 'POST')!;
    expect(JSON.parse(create[1]!.body as string)).toMatchObject({ brandId: BRAND.id, campaignId: 'ca400000-0000-4000-8000-100000000001', name: 'Diwali gift guide', text: 'Gifts for every home', assetIds: ['asset-1'], scheduledAt: null, targets: [{ accountId: 'acc-ig', text: null, title: null, assetIds: null }] });
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/v1/social/posts/new1/submit')).toBe(true);
    expect(replace).toHaveBeenCalledWith('/social/posts/new1');
  });

  it('a published post shows each network’s result, campaign link and numbers; a failed one offers Try again', async () => {
    renderIn('en', <PostComposer post={post()} options={options()} timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText('Published').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Diwali offer' })).toHaveAttribute('href', '/campaigns/ca400000-0000-4000-8000-100000000001');
    expect(screen.getByText('https://instagram.mock.example/p/abc')).toBeInTheDocument();
    expect(screen.getByText('2400 reached · 180 interactions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    const failed = post({ id: 'p2', status: 'failed', can: { edit: false, submit: false, cancel: false, remove: true, retry: true } });
    failed.targets = [{ ...failed.targets[0]!, status: 'failed', lastError: 'token_expired', externalUrl: null, reach: null, engagement: null, attempts: 4 }];
    const fetchMock = vi.fn(async () => json({ ...failed, status: 'scheduled', can: { ...failed.can, retry: false } }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PostComposer post={failed} options={options()} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('Access to the account ended: reconnect it, then press Try again')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/social/posts/p2/retry', expect.objectContaining({ method: 'POST' })));
  });

  // M12 CW9: handles are kept left to right inside Arabic text (Unicode isolation marks).
  it('Arabic: the screen is translated and an Arabic account’s preview runs right to left', () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ timeZone: 'Asia/Dubai', country: 'AE', historyDays: 90, items: [] })));
    const arabic = options({ accounts: [{ id: 'acc-ar', network: 'instagram', handle: '@desertbloom.ae', displayName: 'ديزرت بلوم', language: 'ar', state: 'connected', canPost: true }] });
    renderIn('ar', <PostComposer post={null} options={arabic} timeZone="Asia/Dubai" />);
    expect(screen.getByRole('button', { name: 'إرسال للاعتماد' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('إنستغرام · \u2066@desertbloom.ae\u2069'));
    const preview = screen.getByRole('figure', { name: 'معاينة على إنستغرام' });
    expect(preview).toHaveAttribute('dir', 'rtl');
    expect(preview).toHaveAttribute('lang', 'ar');
  });
});
