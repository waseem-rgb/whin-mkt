// M11-03: /l/<code> follows only http(s) answers from the API; anything else is "link not valid".
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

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
