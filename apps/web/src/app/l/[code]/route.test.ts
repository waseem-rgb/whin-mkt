// M11-03: /l/<code> follows only http(s) answers from the API; anything else is "link not valid".
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, HEAD } from './route';

const call = (code: string) => GET(new NextRequest(`http://localhost:3220/l/${code}`, { headers: { 'user-agent': 'Mozilla/5.0 Safari/604.1' } }), { params: Promise.resolve({ code }) });

describe('/l/<code> (M11-03)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('redirects to the link address with no referrer and no cache, passing the browser on', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://www.lotus-home.example/diwali?utm_source=qr&wl=Dw26Pst' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const answer = await call('Dw26Pst');
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe('https://www.lotus-home.example/diwali?utm_source=qr&wl=Dw26Pst');
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/public\/links\/Dw26Pst$/);
    expect((init.headers as Record<string, string>)['user-agent']).toContain('Safari');
  });

  it('a HEAD request gets the same answer but asks the API not to count it (M11 system test CW9)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://www.lotus-home.example/diwali?wl=Dw26Pst' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const answer = await HEAD(new NextRequest('http://localhost:3220/l/Dw26Pst', { method: 'HEAD', headers: { 'user-agent': 'Mozilla/5.0 Safari/604.1' } }), { params: Promise.resolve({ code: 'Dw26Pst' }) });
    expect(answer.status).toBe(302);
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(/\/v1\/public\/links\/Dw26Pst\?count=0$/);
  });

  it('next.config.ts does not set its own Referrer-Policy on /l/ (it would override no-referrer)', async () => {
    const config = (await import('../../../../next.config')).default;
    const rules = (await config.headers!()) as { source: string; headers: { key: string; value: string }[] }[];
    const referrer = rules.filter((rule) => rule.headers.some((h) => h.key === 'Referrer-Policy'));
    expect(referrer.length).toBeGreaterThan(0);
    for (const rule of referrer) {
      const pattern = new RegExp(`^${rule.source.replace('/:path*', '/.*')}$`);
      expect(pattern.test('/l/Dw26Pst'), rule.source).toBe(false);
      expect(pattern.test('/campaigns'), rule.source).toBe(true);
    }
  });

  it('never follows javascript: or data: answers, bad codes or API errors', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.example']) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url }), { status: 200 })));
      expect((await call('Dw26Pst')).headers.get('location')).toMatch(/\/link-invalid$/);
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 410 })));
    expect((await call('Dw26Pst')).headers.get('location')).toMatch(/\/link-invalid$/);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await call('../etc')).headers.get('location')).toMatch(/\/link-invalid$/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
