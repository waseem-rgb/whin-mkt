// M21-03: the matcher's rules — every signal, its points, the cap, and the helpers.
import { describe, expect, it } from 'vitest';
import { canonicalEmail, foldName, ipNetwork, isCompanyDomain, jaroWinkler, type MatchProfile, orderedPair, scorePair, SIGNAL_POINTS, validThreshold } from './identity-rules.js';

const base = (over: Partial<MatchProfile>): MatchProfile => ({ id: 'x', displayName: 'Someone Else', email: null, phone: null, whatsapp: null, city: null, devices: [], networks: [], ...over });

describe('M21-03 identity rules', () => {
  it('folds names and emails', () => {
    expect(foldName('  Kumar,  Ravi ')).toBe('kumar ravi');
    expect(foldName('Ravi Kumar')).toBe('kumar ravi');
    expect(foldName('José Ñúñez')).toBe('jose nunez');
    expect(canonicalEmail('Ra.Vi+promo@GoogleMail.com')).toBe('ravi@gmail.com');
    expect(canonicalEmail('ravi+x@acme.in')).toBe('ravi@acme.in');
    expect(canonicalEmail('r.avi@acme.in')).toBe('r.avi@acme.in');
    expect(isCompanyDomain('acme.in')).toBe(true);
    expect(isCompanyDomain('gmail.com')).toBe(false);
    expect(isCompanyDomain('lotusretail.test')).toBe(false);
  });

  it('Jaro-Winkler and networks', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('kumar ravi', 'kumar ravi')).toBe(1);
    expect(jaroWinkler('abc', '')).toBe(0);
    expect(ipNetwork('203.0.113.77')).toBe('203.0.113.0/24');
    expect(ipNetwork('::ffff:203.0.113.9')).toBe('203.0.113.0/24');
    expect(ipNetwork('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(ipNetwork('999.1.1.1')).toBeNull();
    expect(ipNetwork('nope')).toBeNull();
  });

  it('scores every signal with its points and explains each', () => {
    const at = new Date('2026-12-01T10:00:00Z');
    const a = base({ id: 'a', displayName: 'Ravi Kumar', email: 'ravi@acme.in', phone: '+919800000001', city: 'Pune', devices: ['d1'], networks: [{ network: '1.2.3.0/24', at }] });
    const b = base({ id: 'b', displayName: 'Kumar Ravi', email: 'r.kumar@gmail.com', whatsapp: '+919800000001', city: 'pune', devices: ['d1'], networks: [{ network: '1.2.3.0/24', at: new Date(at.getTime() + 30 * 60_000) }] });
    const result = scorePair(a, b);
    expect(result.signals.map((signal) => signal.code)).toEqual(['same_phone', 'same_name', 'same_city', 'shared_device', 'same_network']);
    expect(result.signals.every((signal) => signal.points === SIGNAL_POINTS[signal.code])).toBe(true);
    expect(result.score).toBe(100); // 60 + 25 + 5 + 35 + 10, capped
  });

  it('a similar mailbox, a company domain with a similar name, and nothing for strangers', () => {
    const gmail = scorePair(base({ email: 'ravi.k@gmail.com', displayName: 'Ravi K' }), base({ email: 'ravik+shop@gmail.com', displayName: 'Ravi K' }));
    expect(gmail.signals.map((signal) => signal.code)).toEqual(['similar_email', 'same_name']);
    expect(gmail.score).toBe(65);
    const domain = scorePair(base({ email: 'priya.shah@acme.in', displayName: 'Priya Shah' }), base({ email: 'pshah@acme.in', displayName: 'Priya Shaah' }));
    expect(domain.signals.map((signal) => signal.code)).toEqual(['similar_name', 'company_domain_name']);
    expect(scorePair(base({ displayName: 'Asha Rao', city: 'Delhi' }), base({ displayName: 'Imran Ali', city: 'Delhi' }))).toEqual({ score: 5, signals: [{ code: 'same_city', points: 5 }] });
    // Networks more than an hour apart do not count; short names are never "the same name".
    const far = scorePair(base({ displayName: 'Al', networks: [{ network: 'n', at: new Date(0) }] }), base({ displayName: 'Al', networks: [{ network: 'n', at: new Date(2 * 3600_000) }] }));
    expect(far.score).toBe(0);
  });

  it('orders pairs and checks the threshold', () => {
    expect(orderedPair('b', 'a')).toEqual(['a', 'b']);
    expect(validThreshold(85)).toBe(true);
    expect(validThreshold(49)).toBe(false);
    expect(validThreshold(101)).toBe(false);
    expect(validThreshold(90.5)).toBe(false);
    expect(validThreshold('90')).toBe(false);
  });
});
