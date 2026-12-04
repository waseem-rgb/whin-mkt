// M15: the loyalty rules without a database — points by band, product and tier (decimal-safe),
// refunds in proportion, tiers, first-in-first-out expiry, codes and fraud flags.
import { describe, expect, it } from 'vitest';
import { creditExpiry } from './loyalty-store.js';
import { DISCOUNT_CODE, dueToExpire, type EarnRule, newDiscountCode, newReferralCode, pointsFor, pointsToReverse, REFERRAL_CODE, referralFlags, tierFor, toScaled } from './loyalty-rules.js';

const rule = (values: Partial<EarnRule>): EarnRule => ({ id: Math.random().toString(36), kind: 'amount', points: 1, perAmount: '100', minAmount: null, maxAmount: null, matchField: null, matchText: null, multiplier: '1', active: true, ...values });

describe('loyalty rules (M15)', () => {
  it('amounts are decimal strings worked in integers', () => {
    expect(toScaled('1499.5')).toBe(14995000n);
    expect(toScaled('0.0001')).toBe(1n);
    expect(toScaled('-1')).toBeNull();
    expect(toScaled('1e5')).toBeNull();
  });

  it('points: the best amount band, product bonus and multiplier, the tier multiplier (rounded down)', () => {
    const base = rule({ id: 'base', points: 1, perAmount: '100' });
    const big = rule({ id: 'big', points: 2, perAmount: '100', minAmount: '50000' });
    const sofas = rule({ id: 'sofas', kind: 'product', points: 500, perAmount: null, matchField: 'category', matchText: 'Sofas' });
    const lamp = rule({ id: 'lamp', kind: 'product', points: 0, perAmount: null, matchField: 'item', matchText: 'lamp', multiplier: '2' });
    expect(pointsFor({ amount: '1499.99' }, [base, big])).toEqual({ points: 14, ruleIds: ['base'] });
    expect(pointsFor({ amount: '60000' }, [base, big])).toEqual({ points: 1200, ruleIds: ['big'] });
    expect(pointsFor({ amount: '60000', category: 'sofas' }, [base, big, sofas]).points).toBe(1700);
    expect(pointsFor({ amount: '1000', item: 'Brass Lamp' }, [base, lamp]).points).toBe(20);
    // Tier × 1.5 on the earned part, not on the bonus.
    expect(pointsFor({ amount: '1050', category: 'Sofas' }, [base, sofas], '1.5').points).toBe(15 + 500);
    // A band's upper end is not inside it; inactive rules do nothing.
    expect(pointsFor({ amount: '50000' }, [rule({ id: 'x', maxAmount: '50000' })]).points).toBe(0);
    expect(pointsFor({ amount: '5000' }, [rule({ active: false })]).points).toBe(0);
    expect(pointsFor({ amount: 'abc' }, [base]).points).toBe(0);
  });

  it('refunds take back points in proportion, never more than is left', () => {
    expect(pointsToReverse(100, 0, '1000.00', '250.00')).toBe(25);
    expect(pointsToReverse(100, 25, '1000.00', '1000.00')).toBe(75);
    expect(pointsToReverse(100, 90, '1000.00', '500.00')).toBe(10);
  });

  it('tiers: the highest threshold reached', () => {
    const tiers = [
      { id: 'silver', minPoints: 0, multiplier: '1' },
      { id: 'gold', minPoints: 2000, multiplier: '1.5' },
    ];
    expect(tierFor(tiers, 1999)?.id).toBe('silver');
    expect(tierFor(tiers, 2000)?.id).toBe('gold');
    expect(tierFor([], 10)).toBeNull();
  });

  it('fixed expiry is first in, first out: debits use up the oldest points first', () => {
    const jan = new Date('2027-01-31T18:30:00Z');
    const mar = new Date('2027-03-31T18:30:00Z');
    const lots = [
      { points: 100, expiresAt: jan },
      { points: 200, expiresAt: mar },
      { points: -150, expiresAt: null },
    ];
    expect(dueToExpire(lots, new Date('2027-01-01'))).toBe(0);
    expect(dueToExpire(lots, new Date('2027-02-01'))).toBe(0); // the 100 were spent
    expect(dueToExpire(lots, new Date('2027-04-01'))).toBe(150);
    expect(dueToExpire([...lots, { points: -150, expiresAt: null }], new Date('2027-04-01'))).toBe(0); // already expired
  });

  it('points expire at the end of the company-local day, 12 months on', () => {
    const at = new Date('2026-12-04T20:00:00Z'); // 5 Dec 01:30 in Kolkata
    expect(creditExpiry({ expiry_kind: 'fixed', expiry_months: 12, time_zone: 'Asia/Kolkata' }, at)?.toISOString()).toBe('2027-12-05T18:30:00.000Z');
    expect(creditExpiry({ expiry_kind: 'fixed', expiry_months: 1, time_zone: 'Asia/Dubai' }, new Date('2026-12-04T10:00:00Z'))?.toISOString()).toBe('2027-01-04T20:00:00.000Z');
    expect(creditExpiry({ expiry_kind: 'rolling', expiry_months: 12, time_zone: 'Asia/Dubai' }, at)).toBeNull();
  });

  it('codes are unguessable and easy to read; fraud flags', () => {
    const codes = new Set(Array.from({ length: 200 }, newReferralCode));
    expect(codes.size).toBe(200);
    for (const code of codes) expect(code).toMatch(REFERRAL_CODE);
    expect(newDiscountCode()).toMatch(DISCOUNT_CODE);
    expect(referralFlags({ sameDeviceAsOther: true, sameNetworkAsOther: false, sameHousehold: true, joinedLast24h: 5, dailyLimit: 5 })).toEqual(['same_device', 'same_household', 'velocity']);
  });
});
