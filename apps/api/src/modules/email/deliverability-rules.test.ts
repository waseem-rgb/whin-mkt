// M20-14: the deliverability thresholds, the minimum volume, the practice reputation feed and the window.
import { describe, expect, it } from 'vitest';
import { assess, MIN_VOLUME, pausesCategory, practiceReputation, THRESHOLDS, windowStart } from './deliverability.js';

const counts = (sent: number, complaints: number, hardBounces: number) => ({ sent, delivered: sent - hardBounces, hardBounces, softBounces: 0, complaints });

describe('deliverability rules (M20-14)', () => {
  it('uses the thresholds: complaints 0.1 % warn, 0.3 % pause; hard bounces 2 % warn, 5 % pause', () => {
    expect(THRESHOLDS).toEqual({ complaints: { warn: 0.001, pause: 0.003 }, hardBounces: { warn: 0.02, pause: 0.05 } });
    expect(assess(counts(10_000, 9, 199))).toMatchObject({ complaintLevel: 'ok', hardBounceLevel: 'ok', pauseFor: null, complaintRate: 0.0009 });
    expect(assess(counts(10_000, 10, 200))).toMatchObject({ complaintLevel: 'warn', hardBounceLevel: 'warn', pauseFor: null });
    expect(assess(counts(10_000, 30, 100))).toMatchObject({ complaintLevel: 'pause', pauseFor: 'complaints' });
    expect(assess(counts(10_000, 5, 500))).toMatchObject({ hardBounceLevel: 'pause', pauseFor: 'hard_bounces', deliveredRate: 0.95 });
    // Both over: complaints are named.
    expect(assess(counts(1_000, 10, 60)).pauseFor).toBe('complaints');
  });

  it('never pauses on a handful of messages; nothing sent gives no rates', () => {
    expect(assess(counts(MIN_VOLUME - 1, 50, 0))).toMatchObject({ complaintLevel: 'pause', enoughVolume: false, pauseFor: null });
    expect(assess(counts(0, 0, 0))).toMatchObject({ complaintRate: null, hardBounceRate: null, deliveredRate: null, pauseFor: null });
  });

  it('the practice reputation feed is steady per domain and day and follows the rates', () => {
    const ok = { complaintLevel: 'ok' as const, hardBounceLevel: 'ok' as const };
    expect(practiceReputation('lotus.example', '2026-12-11', ok)).toEqual(practiceReputation('LOTUS.example', '2026-12-11', ok));
    expect(['high', 'medium']).toContain(practiceReputation('lotus.example', '2026-12-11', ok).google);
    expect(practiceReputation('lotus.example', '2026-12-11', { complaintLevel: 'warn', hardBounceLevel: 'ok' })).toEqual({ source: 'practice', google: 'low', microsoft: 'yellow' });
    expect(practiceReputation('lotus.example', '2026-12-11', { complaintLevel: 'ok', hardBounceLevel: 'pause' })).toEqual({ source: 'practice', google: 'bad', microsoft: 'red' });
  });

  it('the window is 7 days, or since the last resume', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    expect(windowStart(now, null).toISOString()).toBe('2026-12-04T10:00:00.000Z');
    expect(windowStart(now, new Date('2026-12-10T00:00:00Z')).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(windowStart(now, new Date('2026-11-01T00:00:00Z')).toISOString()).toBe('2026-12-04T10:00:00.000Z');
    expect(pausesCategory('promotional')).toBe(true);
    expect(pausesCategory('transactional')).toBe(false);
  });
});
