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

  it("passes the hosting proxy's visitor address on to the API (only a well-formed address)", () => {
    const url = new URL('https://mkt.example/api/v1/sign-up');
    expect(forwardHeaders(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.2' }), undefined, url).get('x-whin-visitor-ip')).toBe('203.0.113.7');
    expect(forwardHeaders(new Headers({ 'x-forwarded-for': 'not an address' }), undefined, url).get('x-whin-visitor-ip')).toBeNull();
    expect(forwardHeaders(new Headers({ 'x-whin-visitor-ip': '1.2.3.4' }), undefined, url).get('x-whin-visitor-ip')).toBeNull();
  });
});
