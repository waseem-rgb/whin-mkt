import { describe, expect, it } from 'vitest';
import { apiLanguage, apiTarget, forwardHeaders, proxyProblem } from './api-proxy';

describe('API proxy (M00-02)', () => {
  const api = 'http://127.0.0.1:4200';

  it('passes /api/v1/... and /api/health on to the API', () => {
    expect(apiTarget(['v1', 'campaigns'], '?page=2', api)).toBe('http://127.0.0.1:4200/v1/campaigns?page=2');
    expect(apiTarget(['health'], '', api)).toBe('http://127.0.0.1:4200/health');
    expect(apiTarget(['auth', 'sign-in', 'email'], '', api)).toBe('http://127.0.0.1:4200/auth/sign-in/email');
  });

  it('refuses other paths and path tricks', () => {
    expect(apiTarget([], '', api)).toBeNull();
    expect(apiTarget(['admin'], '', api)).toBeNull();
    expect(apiTarget(['v1', '..', 'secret'], '', api)).toBeNull();
    expect(apiTarget(['v1', 'a/b'], '', api)).toBeNull();
  });

  it('answers its own problems in the API error format', async () => {
    const response = proxyProblem('internal_error', 502, 'ref-12345678', 'x');
    expect(response.status).toBe(502);
    expect(response.headers.get('x-request-id')).toBe('ref-12345678');
    expect((await response.json()).error.code).toBe('internal_error');
    const fresh = proxyProblem('not_found', 404, null, 'x');
    expect(fresh.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect((await fresh.json()).error.requestId).toBe(fresh.headers.get('x-request-id'));
  });

  it('asks the API to answer in the language picked in the app, else in the browser language', () => {
    expect(apiLanguage('ar', 'en-GB,en;q=0.9')).toBe('ar');
    expect(apiLanguage(undefined, 'hi-IN')).toBe('hi-IN');
    expect(apiLanguage('xx', 'en')).toBe('en');
    expect(apiLanguage(undefined, null)).toBeNull();
  });

  it('never passes on a browser-supplied X-Forwarded-For (M00-04)', () => {
    const incoming = new Headers({
      'x-forwarded-for': '6.6.6.6',
      'x-whin-client-ip': '7.7.7.7',
      cookie: 'a=b',
      origin: 'http://localhost:3200',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
      authorization: 'Bearer nope',
    });
    const sent = forwardHeaders(incoming, 'hi', new URL('http://localhost:3200/api/v1/session'));
    expect(sent.get('x-forwarded-for')).toBeNull();
    expect(sent.get('x-whin-client-ip')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
    expect(sent.get('cookie')).toBe('a=b');
    expect(sent.get('origin')).toBe('http://localhost:3200');
    expect(sent.get('sec-fetch-site')).toBe('same-origin');
    expect(sent.get('accept-language')).toBe('hi');
    expect(sent.get('x-forwarded-host')).toBe('localhost:3200');
  });
});
