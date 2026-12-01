// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, COMPANY_META, RELOAD_AFTER_MS } from './api-client';
import { REQUEST_HEADERS } from './api-proxy';

const LOTUS = 'a1e00000-0000-4000-8000-000000000002';

describe('company per tab (R1 CW-1)', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    vi.useRealTimers();
  });

  it('every call names the company the page was loaded for, and the proxy passes it on', async () => {
    document.head.innerHTML = `<meta name="${COMPANY_META}" content="${LOTUS}">`;
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }));
    await api('/v1/company', { method: 'PATCH', body: { displayName: 'Lotus' } }, fetchFn);
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ 'X-Company-Id': LOTUS, 'Content-Type': 'application/json' });
    expect(REQUEST_HEADERS).toContain('x-company-id');
  });

  it('409 company_changed: the message comes back for the page to show, then the page reloads', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, configurable: true });
    const body = { error: { code: 'company_changed', message: 'This page was opened for another company.', fields: [] } };
    const result = await api('/v1/company', { method: 'PATCH', body: {} }, vi.fn(async () => new Response(JSON.stringify(body), { status: 409 })));
    expect(result).toMatchObject({ ok: false, problem: { code: 'company_changed', message: 'This page was opened for another company.' } });
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RELOAD_AFTER_MS);
    expect(reload).toHaveBeenCalled();
  });
});
