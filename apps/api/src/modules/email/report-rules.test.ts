// M06-05: the pure report rules (WD-40): machine opens, tracked links and their tokens, rates,
// attribution and revenue per currency.
import { describe, expect, it } from 'vitest';
import {
  attributeOrders,
  clickToken,
  isMachineOpen,
  landingAddress,
  rate,
  readClickToken,
  revenueByCurrency,
  rewriteLinks,
  trackableLinks,
  twoDecimals,
} from './report-rules.js';

const SECRET = 'a-local-test-secret-of-at-least-32-chars';
const T = '11111111-1111-4111-8111-111111111111';
const M = '22222222-2222-4222-8222-222222222222';
const L = '33333333-3333-4333-8333-333333333333';

describe('machine opens (Apple Mail Privacy Protection)', () => {
  it('flags the provider flag, the bare proxy user agent and Apple networks', () => {
    expect(isMachineOpen({ providerFlag: true })).toBe(true);
    expect(isMachineOpen({ userAgent: 'Mozilla/5.0' })).toBe(true);
    expect(isMachineOpen({ ip: '17.58.0.10' })).toBe(true);
    expect(isMachineOpen({ ip: '::ffff:17.1.2.3' })).toBe(true);
    expect(isMachineOpen({ ip: '2620:149:1::5' })).toBe(true);
  });
  it('does not flag a reader on another network with a real user agent', () => {
    expect(isMachineOpen({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', ip: '203.0.113.10' })).toBe(false);
    expect(isMachineOpen({ ip: '18.0.0.1' })).toBe(false);
    expect(isMachineOpen({ ip: 'not an ip' })).toBe(false);
    expect(isMachineOpen({})).toBe(false);
    expect(isMachineOpen({ providerFlag: false, userAgent: null, ip: null })).toBe(false);
  });
});

describe('tracked links', () => {
  const html = '<a href="https://shop.example/a?x=1&amp;y=2">A</a> <a href="https://shop.example/a?x=1&amp;y=2">again</a> <a href="http://plain.example/">no</a> <a href="https://app.example/eu/tok">unsub</a> <a href="mailto:a@b.example">m</a>';
  it('finds https links once, decoded, skipping our own', () => {
    expect(trackableLinks(html, (url) => url.startsWith('https://app.example/'))).toEqual(['https://shop.example/a?x=1&y=2']);
  });
  it('rewrites only the links given an address', () => {
    const out = rewriteLinks(html, (url) => (url === 'https://shop.example/a?x=1&y=2' ? 'https://app.example/r/T' : null));
    expect(out.match(/https:\/\/app\.example\/r\/T/g)).toHaveLength(2);
    expect(out).toContain('href="http://plain.example/"');
    expect(out).toContain('href="https://app.example/eu/tok"');
  });
  it('signs tokens per company, message and link; a changed part is refused', () => {
    const token = clickToken(SECRET, T, M, L);
    expect(readClickToken(SECRET, token)).toEqual({ tenantId: T, messageId: M, linkId: L });
    const parts = token.split('.');
    const swapped = [parts[0], parts[2], parts[1], parts[3]].join('.');
    expect(readClickToken(SECRET, swapped)).toBeNull();
    expect(readClickToken('another-secret-another-secret-another', token)).toBeNull();
    expect(readClickToken(SECRET, `${token}x`)).toBeNull();
    expect(readClickToken(SECRET, 'a.b.c')).toBeNull();
    expect(readClickToken(SECRET, 42)).toBeNull();
  });
  it('the landing address keeps the recorded address and adds the click id', () => {
    expect(landingAddress('https://shop.example/p?q=1#top', 'C1')).toBe('https://shop.example/p?q=1&wmc=C1#top');
    expect(landingAddress('https://shop.example/p?wmc=evil', 'C1')).toBe('https://shop.example/p?wmc=C1');
    expect(landingAddress('javascript:alert(1)', 'C1')).toBeNull();
    expect(landingAddress('http://shop.example/', 'C1')).toBeNull();
    expect(landingAddress('https://user:pw@shop.example/', 'C1')).toBeNull();
  });
});

describe('rates', () => {
  it('one decimal, half up, null without a denominator', () => {
    expect(rate(1, 3)).toBe('33.3');
    expect(rate(2, 3)).toBe('66.7');
    expect(rate(1, 8)).toBe('12.5');
    expect(rate(5, 5)).toBe('100.0');
    expect(rate(0, 7)).toBe('0.0');
    expect(rate(3, 0)).toBeNull();
  });
});

describe('attribution (last email click within 7 days)', () => {
  const day = 86_400_000;
  const t0 = new Date('2026-11-08T00:00:00Z').getTime();
  const click = (id: string, sendId: string, at: number, extra: Partial<{ contactId: string | null; email: string; brandId: string }> = {}) => ({
    id,
    sendId,
    brandId: extra.brandId ?? 'B',
    contactId: extra.contactId ?? 'P',
    email: extra.email ?? 'p@example.in',
    at: new Date(at),
  });
  const order = (id: string, at: number, extra: Partial<{ contactId: string | null; email: string | null; clickId: string | null; brandId: string }> = {}) => ({
    id,
    brandId: extra.brandId ?? 'B',
    contactId: extra.contactId === undefined ? 'P' : extra.contactId,
    email: extra.email === undefined ? null : extra.email,
    clickId: extra.clickId ?? null,
    orderedAt: new Date(at),
  });

  it('the last click before the order wins; later clicks and old clicks do not count', () => {
    const clicks = [click('c1', 'S1', t0), click('c2', 'S2', t0 + 2 * day), click('c3', 'S3', t0 + 5 * day)];
    expect(attributeOrders([order('o1', t0 + 3 * day)], clicks)).toEqual([{ orderId: 'o1', sendId: 'S2', clickId: 'c2', rule: 'last_click' }]);
    expect(attributeOrders([order('o2', t0 + 2 * day + 7 * day + 1)], clicks.slice(0, 2))).toEqual([]);
    expect(attributeOrders([order('o3', t0 - 1)], clicks)).toEqual([]);
  });
  it('the click id passed back wins over a later click; the same address counts as the same person', () => {
    const clicks = [click('c1', 'S1', t0), click('c2', 'S2', t0 + day)];
    expect(attributeOrders([order('o1', t0 + 2 * day, { clickId: 'c1' })], clicks)[0]).toMatchObject({ sendId: 'S1', rule: 'click_id' });
    expect(attributeOrders([order('o2', t0 + 2 * day, { contactId: null, email: 'P@EXAMPLE.IN' })], clicks)[0]).toMatchObject({ sendId: 'S2', rule: 'last_click' });
  });
  it('another brand, another person or no click: not attributed', () => {
    const clicks = [click('c1', 'S1', t0, { brandId: 'OTHER' }), click('c2', 'S2', t0, { contactId: 'Q', email: 'q@example.in' })];
    expect(attributeOrders([order('o1', t0 + day)], clicks)).toEqual([]);
    expect(attributeOrders([order('o2', t0 + day, { clickId: 'c1' })], clicks)).toEqual([]);
  });
});

describe('revenue per currency', () => {
  it('sums in decimal units, never mixes currencies, per recipient rounded half up', () => {
    const totals = revenueByCurrency(
      [
        { currency: 'INR', amount: '4999.00' },
        { currency: 'INR', amount: '1250.5000' },
        { currency: 'AED', amount: '0.10' },
        { currency: 'AED', amount: '0.20' },
        { currency: 'INR', amount: '899' },
      ],
      8,
    );
    expect(totals).toEqual([
      { currency: 'AED', orders: 2, revenue: '0.30', perRecipient: '0.04' },
      { currency: 'INR', orders: 3, revenue: '7148.50', perRecipient: '893.56' },
    ]);
    expect(revenueByCurrency([{ currency: 'INR', amount: '10' }], 0)[0]!.perRecipient).toBeNull();
  });
  it('two decimals from ten-thousandths', () => {
    expect(twoDecimals(12345n)).toBe('1.23');
    expect(twoDecimals(12350n)).toBe('1.24');
    expect(twoDecimals(0n)).toBe('0.00');
  });
});
