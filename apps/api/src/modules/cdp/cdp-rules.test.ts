// M21-01: the Events API's pure rules — reading events, cleaning properties, keys and consent.
import { describe, expect, it } from 'vitest';
import { CDP_LIMITS, cleanProperties, consentDecision, keyFrom, readBody, readEvent, readOrigin } from './cdp-rules.js';

const now = new Date('2026-12-11T10:00:00Z');

describe('M21-01 reading an event', () => {
  it('reads track, page, screen and identify calls with their ids', () => {
    const track = readEvent({ type: 'track', event: 'Order Completed', anonymousId: 'anon-1234567', properties: { total: 1200, plan: 'pro' }, messageId: 'm-1' }, now);
    expect(track).toMatchObject({ ok: true, event: { type: 'track', name: 'Order Completed', anonymousId: 'anon-1234567', userId: null, messageId: 'm-1', properties: { total: 1200, plan: 'pro' } } });
    const page = readEvent({ type: 'page', name: 'Pricing', userId: 42, properties: { path: '/pricing?email=a@b.example', url: 'https://x.example/pricing?q=1' } }, now);
    expect(page.ok && page.event).toMatchObject({ userId: '42', context: { page: { path: '/pricing' } }, properties: {} });
    const screen = readEvent({ type: 'screen', name: 'Cart', anonymousId: 'device-12345678' }, now);
    expect(screen.ok && screen.event.context.screen).toBe('Cart');
    const identify = readEvent({ type: 'identify', userId: 'u-1', traits: { email: 'asha@example.test', phone: '+91 98123 45678', plan: 'ignored' } }, now);
    expect(identify.ok && identify.event.traits).toEqual({ email: 'asha@example.test', phone: '+91 98123 45678' });
  });

  it('refuses events without ids, with bad types or names, or from the future', () => {
    expect(readEvent({ type: 'track', event: 'x' }, now).ok).toBe(false);
    expect(readEvent({ type: 'alias', userId: 'u' }, now).ok).toBe(false);
    expect(readEvent({ type: 'track', userId: 'u' }, now).ok).toBe(false);
    expect(readEvent({ type: 'track', event: '<script>', userId: 'u' }, now).ok).toBe(false);
    expect(readEvent({ type: 'track', event: 'ok', anonymousId: 'short' }, now).ok).toBe(false);
    expect(readEvent({ type: 'track', event: 'ok', userId: 'u', timestamp: '2027-01-01T00:00:00Z' }, now).ok).toBe(false);
    expect(readEvent({ type: 'track', event: 'ok', userId: 'u', timestamp: 'yesterday' }, now).ok).toBe(false);
  });

  it('reads the consent flags the app sends', () => {
    const read = readEvent({ type: 'track', event: 'x', userId: 'u', context: { consent: { analytics: true, marketing: 'yes' } } }, now);
    expect(read.ok && read.event.consent).toEqual({ analytics: true });
  });

  it('limits one event to 32 KB', () => {
    const big = { type: 'track', event: 'x', userId: 'u', properties: { note: 'a'.repeat(400), list: Array.from({ length: 40 }, () => 'b'.repeat(400)) } };
    expect(readEvent(big, now).ok).toBe(true);
    const tooBig = { type: 'track', event: 'x', userId: 'u', properties: Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`k${i}`, 'c'.repeat(700)])) };
    expect(JSON.stringify(tooBig).length).toBeGreaterThan(CDP_LIMITS.eventBytes);
    expect(readEvent(tooBig, now).ok).toBe(false);
  });
});

describe('M21-01 cleaning properties', () => {
  it('masks values that look like emails or phone numbers, nested too', () => {
    const cleaned = cleanProperties({ email: 'asha@example.test', phone: '+91 98123 45678', plan: 'pro', amount: 1200, nested: { mobile: 9812345678, ok: true }, tags: ['x', 'y@z.example'] });
    expect(cleaned).toEqual({ ok: true, hidden: 4, properties: { email: '[hidden]', phone: '[hidden]', plan: 'pro', amount: 1200, nested: { mobile: '[hidden]', ok: true }, tags: ['x', '[hidden]'] } });
  });

  it('refuses more than 50 keys, more than 3 levels and bad keys', () => {
    expect(cleanProperties(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, i]))).ok).toBe(false);
    expect(cleanProperties({ a: { b: { c: { d: 1 } } } }).ok).toBe(false);
    expect(cleanProperties({ a: { b: { c: 1 } } }).ok).toBe(true);
    expect(cleanProperties({ '__proto__': 1 }).ok).toBe(true);
    expect(cleanProperties(JSON.parse('{"__proto__": 1}')).ok).toBe(false);
    expect(cleanProperties({ 'bad key!': 1 }).ok).toBe(false);
    expect(cleanProperties({ n: Number.NaN }).ok).toBe(false);
  });
});

describe('M21-01 request bodies and keys', () => {
  it('takes one event or a batch of at most 100', () => {
    expect(readBody({ type: 'track', event: 'x', userId: 'u', writeKey: 'k' })).toMatchObject({ ok: true, writeKey: 'k', events: [{ type: 'track' }], batch: false });
    expect(readBody({ batch: [{}, {}] })).toMatchObject({ ok: true, events: [{}, {}], batch: true });
    expect(readBody({ batch: Array.from({ length: 101 }, () => ({})) })).toEqual({ ok: false, code: 'cdp_batch_too_large' });
    expect(readBody({ batch: [] })).toEqual({ ok: false, code: 'cdp_event_invalid' });
    expect(readBody('text')).toEqual({ ok: false, code: 'cdp_event_invalid' });
  });

  it('reads the key from Bearer, Basic (Segment style) or the body', () => {
    expect(keyFrom('Bearer whcdp_abc', null)).toBe('whcdp_abc');
    expect(keyFrom(`Basic ${Buffer.from('whcdp_abc:').toString('base64')}`, null)).toBe('whcdp_abc');
    expect(keyFrom(undefined, 'whcdp_body')).toBe('whcdp_body');
  });

  it('reads allowed origins', () => {
    expect(readOrigin('https://Shop.Example')).toBe('https://shop.example');
    expect(readOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(readOrigin('https://shop.example/path')).toBeNull();
    expect(readOrigin('javascript:alert(1)')).toBeNull();
  });
});

describe('M21-01 consent decision (WD-248)', () => {
  const base = { required: true, flags: {}, privacySignal: false };
  it('without consent where the pack requires it: counted only', () => {
    expect(consentDecision(base)).toEqual({ keep: false, link: false });
    expect(consentDecision({ ...base, required: false })).toEqual({ keep: true, link: false });
  });
  it('analytics keeps; marketing also names the person', () => {
    expect(consentDecision({ ...base, flags: { analytics: true } })).toEqual({ keep: true, link: false });
    expect(consentDecision({ ...base, flags: { analytics: true, marketing: true } })).toEqual({ keep: true, link: true });
    expect(consentDecision({ ...base, flags: { marketing: true } })).toEqual({ keep: false, link: false });
  });
  it('the ledger: a withdrawal always wins; a given counts when the app says nothing', () => {
    expect(consentDecision({ ...base, flags: { analytics: true, marketing: true }, ledger: { analytics: 'given', marketing: 'withdrawn' } })).toEqual({ keep: true, link: false });
    expect(consentDecision({ ...base, flags: { analytics: true, marketing: true }, ledger: { analytics: 'objected', marketing: 'given' } })).toEqual({ keep: false, link: false });
    expect(consentDecision({ ...base, ledger: { analytics: 'given', marketing: 'given' } })).toEqual({ keep: true, link: true });
    expect(consentDecision({ ...base, flags: { marketing: false }, ledger: { analytics: 'given', marketing: 'given' } })).toEqual({ keep: true, link: false });
  });
  it('a privacy signal drops everything', () => {
    expect(consentDecision({ ...base, flags: { analytics: true, marketing: true }, privacySignal: true })).toEqual({ keep: false, link: false });
  });
});
