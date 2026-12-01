import { describe, expect, it } from 'vitest';
import { apiLanguage, apiTarget, proxyProblem } from './api-proxy';

describe('API proxy (M00-02)', () => {
  const api = 'http://127.0.0.1:4200';

  it('passes /api/v1/... and /api/health on to the API', () => {
    expect(apiTarget(['v1', 'campaigns'], '?page=2', api)).toBe('http://127.0.0.1:4200/v1/campaigns?page=2');
    expect(apiTarget(['health'], '', api)).toBe('http://127.0.0.1:4200/health');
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
});
