import { describe, expect, it } from 'vitest';
import { forwardHeaders } from './api-proxy';
import { mocksAllowed, pilotMode } from './pilot';

describe('pilot mode on the web (hosted test site)', () => {
  it('reads PILOT_MODE; the practice tools show outside production and on a pilot site', () => {
    expect(pilotMode({ PILOT_MODE: 'true' })).toBe(true);
    expect(pilotMode({})).toBe(false);
    expect(mocksAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(mocksAllowed({ NODE_ENV: 'production', PILOT_MODE: 'true' })).toBe(true);
    expect(mocksAllowed({ NODE_ENV: 'development' })).toBe(true);
  });

  it("passes the hosting proxy's visitor address on to the API (rightmost entry, well-formed, with the shared secret)", () => {
    const url = new URL('https://mkt.example/api/v1/sign-up');
    const secret = 'proxy-secret-for-tests-0123456789abcdef';
    // The visitor typed 198.51.100.9 themselves; Caddy appended the real address last.
    const passed = forwardHeaders(new Headers({ 'x-forwarded-for': '198.51.100.9, 203.0.113.7' }), undefined, url, secret);
    expect(passed.get('x-whin-visitor-ip')).toBe('203.0.113.7');
    expect(passed.get('x-whin-proxy-secret')).toBe(secret);
    expect(forwardHeaders(new Headers({ 'x-forwarded-for': 'not an address' }), undefined, url, secret).get('x-whin-visitor-ip')).toBeNull();
    expect(forwardHeaders(new Headers({ 'x-whin-visitor-ip': '1.2.3.4' }), undefined, url, secret).get('x-whin-visitor-ip')).toBeNull();
    // No secret configured: nothing is passed on (the API would not believe it anyway).
    const none = forwardHeaders(new Headers({ 'x-forwarded-for': '203.0.113.7', 'x-whin-proxy-secret': 'forged' }), undefined, url, '');
    expect(none.get('x-whin-visitor-ip')).toBeNull();
    expect(none.get('x-whin-proxy-secret')).toBeNull();
  });
});
