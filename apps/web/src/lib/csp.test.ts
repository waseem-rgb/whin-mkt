import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from '../proxy';
import { contentSecurityPolicy, isEmbeddablePage } from './csp';

describe('Content-Security-Policy (R1 CW-3)', () => {
  it('production: nonce scripts only, no eval, no inline script without the nonce, no framing by others', () => {
    const policy = contentSecurityPolicy({ nonce: 'abc', development: false });
    expect(policy).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).not.toContain('ws:');
  });

  it('every page answer (also the sign-in redirect) carries a policy with a new nonce', () => {
    const first = proxy(new NextRequest('http://localhost:3230/sign-in'));
    const second = proxy(new NextRequest('http://localhost:3230/settings'));
    const policies = [first, second].map((answer) => answer.headers.get('content-security-policy') ?? '');
    for (const policy of policies) expect(policy).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(policies[0]!.match(/nonce-([^']+)/)![1]).not.toBe(policies[1]!.match(/nonce-([^']+)/)![1]);
  });

  it('M16 review CW-2: only the hosted survey page (public key) may be framed, not a personal invite page', () => {
    expect(isEmbeddablePage('/s/abcdefgh12345678')).toBe(true);
    expect(isEmbeddablePage(`/s/${'A'.repeat(43)}`)).toBe(false);
    expect(isEmbeddablePage(`/s/${'a1_-'.repeat(10)}abc`)).toBe(false);
    expect(isEmbeddablePage('/f/key')).toBe(true);
    expect(isEmbeddablePage('/settings')).toBe(false);
  });
});
