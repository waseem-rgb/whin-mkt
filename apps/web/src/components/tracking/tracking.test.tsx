// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { BannerTexts } from '@/lib/site-script';
import type { BannerAnswer, LinkOptions, LinksAnswer, SitesAnswer, UtmRulesAnswer } from '@/lib/tracking';
import { WhinUiProviders } from '../whin-ui-providers';
import { BannerEditor } from './banner-editor';
import { LinksPanel } from './links-panel';
import { UtmRulesPanel } from './utm-rules-panel';
import { WebsiteTrackingSettings } from './website-tracking-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/website-tracking' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const BRAND = { id: 'b1000000-0000-4000-8000-000000000001', name: 'Lotus Home' };
const words = (title: string, accept: string, reject: string): BannerTexts => ({
  title,
  body: 'We use cookies to count visits.',
  acceptAll: accept,
  rejectAll: reject,
  customise: 'Choose',
  save: 'Save choices',
  necessary: 'Necessary',
  necessaryText: 'Needed for the site.',
  analytics: 'Analytics',
  analyticsText: 'Counting visits.',
  marketing: 'Marketing',
  marketingText: 'Offers.',
  policyLink: 'Privacy notice',
  settingsLink: 'Cookie settings',
});
const EN = words('We use cookies', 'Accept all', 'Reject all');
const AR = { ...words('نستخدم ملفات تعريف الارتباط', 'قبول الكل', 'رفض الكل') };

const sites = (change: Partial<SitesAnswer['items'][number]> = {}): SitesAnswer => ({
  items: [
    {
      brand: BRAND,
      siteKey: 'st_lotushome_site_0001',
      snippet: '<script src="http://localhost:3220/t/st_lotushome_site_0001.js" async></script>',
      allowedDomains: ['www.lotus-home.example'],
      pageDomains: [],
      status: 'installed',
      lastSeenAt: '2026-12-04T09:30:00.000Z',
      lastSeenHost: 'www.lotus-home.example',
      check: null,
      views30: 1234,
      banner: { status: 'on', version: 2, languages: ['en', 'hi'] },
      canEdit: true,
      ...change,
    },
  ],
  rules: { consentRequired: true, anonymousCount: true, retentionDays: 180, consentProofDays: 1095, eventFields: ['value', 'item_id'] },
  origin: 'http://localhost:3220',
});

const banner = (change: Partial<BannerAnswer> = {}): BannerAnswer => ({
  brand: BRAND,
  banner: { saved: true, status: 'on', version: 2, languages: ['en'], defaultLanguage: 'en', texts: { en: EN }, policyUrl: 'https://www.lotus-home.example/privacy', position: 'bottom', updatedAt: '2026-12-01T10:00:00.000Z' },
  defaults: { en: EN, ar: AR, hi: words('हम कुकीज़ का उपयोग करते हैं', 'सभी स्वीकार करें', 'सभी अस्वीकार करें') },
  colours: { primary: '#1d4ed8', buttonText: '#ffffff', background: '#ffffff', text: '#111827' },
  choices30: { acceptAll: 12, rejectAll: 5, custom: 3, withdraw: 1 },
  canEdit: true,
  ...change,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Settings › Website tracking (M11-01)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the snippet, the live status and the country rules; Check install asks the API (no call to the website)', async () => {
    const checked = sites({ check: { at: '2026-12-04T10:00:00.000Z', result: 'found', host: 'www.lotus-home.example' } });
    const fetchMock = vi.fn(async (url: string) => (String(url).includes('/check') ? json(checked) : json(banner())));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <WebsiteTrackingSettings initial={sites()} banner={banner()} brandId={BRAND.id} timeZone="Asia/Kolkata" grouping="lakh" />);
    expect(screen.getByText('Installed')).toBeInTheDocument();
    expect(screen.getByText(/Last seen .* on www.lotus-home.example/)).toBeInTheDocument();
    expect(screen.getByText('1,234 page views in the last 30 days')).toBeInTheDocument();
    expect((screen.getByLabelText('Site script') as HTMLTextAreaElement).value).toContain('/t/st_lotushome_site_0001.js');
    expect(screen.getByText(/kept for 180 days/)).toBeInTheDocument();
    expect(screen.getByText(/only after they agree to analytics cookies/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check install' }));
    expect(await screen.findByText('Found')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(`/api/v1/tracking/sites/${BRAND.id}/check`);
  });

  it('a brand without a key offers to make one; a wrong domain shows under the field', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return json({ error: { code: 'validation_failed', message: 'x', fields: [{ field: 'allowedDomains.0', code: 'tracking_domain_invalid', message: 'Not a domain name.' }] } }, 400);
      return json(banner());
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <WebsiteTrackingSettings initial={sites({ siteKey: null, snippet: null, status: 'no_key' })} banner={banner()} brandId={BRAND.id} timeZone="UTC" grouping="lakh" />);
    expect(screen.getByRole('button', { name: 'Make the site key' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Allowed domains'), { target: { value: 'https://bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save domains' }));
    expect(await screen.findByText('Not a domain name.')).toBeInTheDocument();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ allowedDomains: ['https://bad'] });
  });

  it('read-only users get no buttons', () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(banner())));
    renderIn('en', <WebsiteTrackingSettings initial={sites({ canEdit: false })} banner={banner({ canEdit: false })} brandId={BRAND.id} timeZone="UTC" grouping="lakh" />);
    expect(screen.queryByRole('button', { name: 'Check install' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save domains' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save banner' })).toBeNull();
    expect(screen.getByText(/the banner is changed by people who manage privacy notices/)).toBeInTheDocument();
  });

  it('refreshes "last seen" by itself while the page is open', async () => {
    vi.useFakeTimers();
    const later = sites({ lastSeenAt: '2026-12-04T11:45:00.000Z', lastSeenHost: 'shop.lotus-home.example' });
    const fetchMock = vi.fn(async () => json(later));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <WebsiteTrackingSettings initial={sites()} banner={banner()} brandId={BRAND.id} timeZone="UTC" grouping="lakh" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText(/on shop.lotus-home.example/)).toBeInTheDocument();
  });
});

describe('the cookie banner editor (M11-02)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('preview: Reject all and Accept all look the same; Choose shows the three categories with Necessary always on', () => {
    renderIn('en', <BannerEditor initial={banner()} timeZone="UTC" />);
    const preview = screen.getByTestId('banner-preview');
    const reject = within(preview).getByRole('button', { name: 'Reject all' });
    const accept = within(preview).getByRole('button', { name: 'Accept all' });
    expect(reject.getAttribute('style')).toBe(accept.getAttribute('style'));
    fireEvent.click(within(preview).getByRole('button', { name: 'Choose' }));
    const boxes = within(preview).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
    expect(screen.getByText(/12 accepted all, 5 rejected all/)).toBeInTheDocument();
  });

  it('adding Arabic fills the pack words and previews right to left; saving sends every language and tells about the new version', async () => {
    const saved = banner({ banner: { ...banner().banner, version: 3, languages: ['en', 'ar'], texts: { en: EN, ar: AR } } });
    const fetchMock = vi.fn(async () => json(saved));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <BannerEditor initial={banner()} timeZone="UTC" />);
    fireEvent.click(screen.getByLabelText('Arabic'));
    const preview = screen.getByTestId('banner-preview');
    expect(preview.getAttribute('dir')).toBe('rtl');
    expect(within(preview).getByRole('button', { name: 'رفض الكل' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save banner' }));
    expect(await screen.findByText('Banner saved as version 3. Visitors will be asked again.')).toBeInTheDocument();
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.languages).toEqual(['en', 'ar']);
    expect(body.texts.ar.rejectAll).toBe('رفض الكل');
    expect(body.texts.en.acceptAll).toBe('Accept all');
  });

  it('in Arabic the screen speaks Arabic', () => {
    renderIn('ar', <BannerEditor initial={banner()} timeZone="UTC" />);
    expect(screen.getByRole('button', { name: MESSAGES.ar['tracking.banner.save'] })).toBeInTheDocument();
    expect(screen.getByLabelText(MESSAGES.ar['tracking.banner.on'])).toBeChecked();
  });
});

const options: LinkOptions = {
  brands: [BRAND],
  campaigns: [
    {
      id: 'ca400000-0000-4000-8000-100000000001',
      name: 'Diwali Sale 2026',
      brandId: BRAND.id,
      activities: [{ id: 'ac000000-0000-4000-8000-000000000001', name: 'Diwali email', type: 'email', destination: 'https://www.lotus-home.example/diwali', utm: { source: 'email', medium: 'email', campaign: 'diwali-2026', content: 'hero' } }],
    },
  ],
  rules: { sources: ['email', 'facebook', 'qr'], mediums: ['email', 'paid_social', 'print'], separator: '-' },
  origin: 'http://localhost:3220',
  canEdit: true,
};
const links: LinksAnswer = {
  items: [
    {
      id: 'l1000000-0000-4000-8000-000000000001',
      brand: BRAND,
      campaign: { id: options.campaigns[0]!.id, name: 'Diwali Sale 2026' },
      activity: null,
      code: 'Dw26Pst',
      shortUrl: 'http://localhost:3220/l/Dw26Pst',
      name: 'Diwali poster',
      destination: 'https://www.lotus-home.example/diwali',
      utm: { utm_source: 'qr', utm_medium: 'print', utm_campaign: 'diwali-2026' },
      targetUrl: 'https://www.lotus-home.example/diwali?utm_source=qr&utm_medium=print&utm_campaign=diwali-2026&wl=Dw26Pst',
      domainCheck: 'brand',
      status: 'active',
      expiresAt: null,
      clicks: 128,
      lastClickedAt: '2026-12-03T10:00:00.000Z',
      createdBy: 'Priya Sharma',
      createdAt: '2026-11-20T10:00:00.000Z',
    },
  ],
  totalClicks: 128,
  canEdit: true,
};

describe('short links (M11-03)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists links per campaign with clicks; the builder fills an activity\'s tags, flags typos and needs a yes for outside domains', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/utm/check')) return json({ tags: {}, issues: [{ field: 'utm_campaign', kind: 'separator', value: 'diwali_2026', suggestion: 'diwali-2026' }], similarCampaigns: [], rules: options.rules });
      if (init?.method === 'POST') return json({ error: { code: 'validation_failed', message: 'x', fields: [{ field: 'destination', code: 'link_other_domain', message: 'Not on the brand’s domains.' }] } }, 400);
      return json(links);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <LinksPanel initial={links} options={options} campaignId={null} timeZone="UTC" grouping="lakh" />);
    expect(screen.getByText('1 links · 128 clicks')).toBeInTheDocument();
    expect(screen.getAllByText('Diwali poster').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'New short link' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Campaign'), { target: { value: options.campaigns[0]!.id } });
    expect((within(dialog).getByLabelText(/Campaign tag/) as HTMLInputElement).value).toBe('diwali-sale-2026');
    fireEvent.change(within(dialog).getByLabelText('Campaign activity'), { target: { value: 'ac000000-0000-4000-8000-000000000001' } });
    expect((within(dialog).getByLabelText(/Address the link opens/) as HTMLInputElement).value).toBe('https://www.lotus-home.example/diwali');
    expect((within(dialog).getByLabelText(/Source/) as HTMLSelectElement).value).toBe('email');
    fireEvent.change(within(dialog).getByLabelText(/Campaign tag/), { target: { value: 'diwali_2026' } });
    expect(await within(dialog).findByText(/joins words the other way\. Use "diwali-2026"\./, {}, { timeout: 2000 })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Address the link opens/), { target: { value: 'https://partner.example/x' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make link' }));
    expect(await within(dialog).findByText(/not on the brand's domains/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('I understand, use this address anyway')).not.toBeChecked();
  });

  it('a Viewer sees the list but cannot make links', () => {
    renderIn('en', <LinksPanel initial={{ ...links, canEdit: false }} options={{ ...options, canEdit: false }} campaignId={null} timeZone="UTC" grouping="lakh" />);
    expect(screen.queryByRole('button', { name: 'New short link' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Many links' })).toBeNull();
  });
});

describe('UTM rules (M11-03)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const rules: UtmRulesAnswer = { ...options.rules, saved: true, canEdit: true };

  it('checks a pasted address and shows each problem with its fix', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        tags: {},
        issues: [
          { field: 'utm_source', kind: 'not_allowed', value: 'Facebok', suggestion: 'facebook' },
          { field: 'utm_medium', kind: 'spaces', value: 'paid social', suggestion: 'paid-social' },
        ],
        similarCampaigns: ['diwali-2026'],
        rules: options.rules,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <UtmRulesPanel initial={rules} />);
    fireEvent.change(screen.getByLabelText('Address with UTM tags'), { target: { value: 'https://x.example/?utm_source=Facebok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Source (utm_source) "Facebok" is not in the company\'s list. Use "facebook".')).toBeInTheDocument();
    expect(screen.getByText(/Another link already uses the campaign tag "diwali-2026"/)).toBeInTheDocument();
  });

  it('saves the lists one per line; read-only without company:edit', async () => {
    const fetchMock = vi.fn(async () => json({ ...rules, sources: ['email', 'qr'] }));
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderIn('en', <UtmRulesPanel initial={rules} />);
    fireEvent.change(screen.getByLabelText('Allowed sources'), { target: { value: 'email\nqr\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText('UTM rules saved.')).toBeInTheDocument();
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ sources: ['email', 'qr'], mediums: ['email', 'paid_social', 'print'], separator: '-' });
    unmount();
    renderIn('hi', <UtmRulesPanel initial={{ ...rules, canEdit: false }} />);
    expect(screen.queryByRole('button', { name: MESSAGES.hi['tracking.rules.save'] })).toBeNull();
    expect(screen.getByText(MESSAGES.hi['tracking.rules.readOnly'])).toBeInTheDocument();
  });
});
