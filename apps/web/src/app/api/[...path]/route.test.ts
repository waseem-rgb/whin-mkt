// M11 system test MF1: a page this app hosts (its own host or a brand's custom domain) calls the site
// script's /api/v1/public/sites/... through this proxy. A same-origin fetch sends no Origin, so the
// proxy passes on what the API needs to check the allowed domains: the page's origin (from the
// Referer, cut to scheme + host), Sec-Fetch-Site and the host the request came in on — and never a
// path, query or a browser's own X-Forwarded-For.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/i18n/server', () => ({ getDeviceI18n: async () => ({ t: (key: string) => key }) }));

const { GET } = await import('./route');

const call = (url: string, headers: Record<string, string>) => {
  const path = new URL(url).pathname.split('/').slice(2);
  return GET(new Request(url, { headers }), { params: Promise.resolve({ path }) });
};

describe('/api proxy → site script calls (M11 system test MF1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a hosted page\'s same-origin hit reaches the API with its origin, Sec-Fetch-Site and the host it came in on', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const answer = await call('http://localhost:3220/api/v1/public/sites/st_lotushome_site_0001/collect?e=pv&a=1&v=REFERERVIA_PROXY0001&p=/x', {
      host: 'localhost:3220',
      referer: 'http://localhost:3220/p/lotus-home/diwali-gift-guide?email=a@b.example',
      'sec-fetch-site': 'same-origin',
      'sec-gpc': '1',
      'user-agent': 'Mozilla/5.0 Safari/604.1',
      'x-forwarded-for': '6.6.6.6',
    });
    expect(answer.status).toBe(204);
    const [target, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).toMatch(/\/v1\/public\/sites\/st_lotushome_site_0001\/collect\?e=pv&a=1/);
    const sent = init.headers as Headers;
    expect(sent.get('referer')).toBe('http://localhost:3220/');
    expect(sent.get('sec-fetch-site')).toBe('same-origin');
    expect(sent.get('x-forwarded-host')).toBe('localhost:3220');
    expect(sent.get('sec-gpc')).toBe('1');
    expect(sent.get('x-forwarded-for')).toBeNull();
  });

  it('a brand\'s custom domain: the same, with that domain as the host', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await call('https://offers.lotus-home.example/api/v1/public/sites/st_lotushome_site_0001/consent?c=GENUINEGENUINE0001&x=a&bv=1&l=en', {
      host: 'offers.lotus-home.example',
      referer: 'https://offers.lotus-home.example/diwali',
      'sec-fetch-site': 'same-origin',
      'user-agent': 'Mozilla/5.0 Safari/604.1',
    });
    const sent = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Headers;
    expect(sent.get('referer')).toBe('https://offers.lotus-home.example/');
    expect(sent.get('x-forwarded-host')).toBe('offers.lotus-home.example');
  });

  it('the Referer is passed on only for the public site calls, never for signed-in API calls', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await call('http://localhost:3220/api/v1/session', { host: 'localhost:3220', referer: 'http://localhost:3220/settings/team' });
    expect(((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Headers).get('referer')).toBeNull();
  });
});
