// M13-03 and M13-04 rules (no database): who may be sent as a conversion and with what, the
// platforms' request bodies (hashes only), dedupe ids and retries; the pacing caps and suggestions.
import { describe, expect, it } from 'vitest';
import { readClickIds, readTracking } from '../leads/form-rules.js';
import { cameFrom, conversionEventId, conversionIdentity, conversionPayload, nextAttempt, STRICT_CONVERSION_RULE } from './ads-conversion-rules.js';
import { type Cap, checkChange, daysLeft, type PacedCampaign, suggest } from './ads-pacing-rules.js';
import { sha256 } from './ads-rules.js';
import type { ConsentState } from './ads-rules.js';

const person = { email: ' Asha.Rao@Example.test ', phone: '+91 98123 45678', whatsapp: null };
const consents = (...given: string[]) => new Map<string, ConsentState>(given.map((purpose) => [purpose, 'given']));

describe('M13-03 offline conversion rules', () => {
  it('click ids are read from the form or the page address, only when they look like one', () => {
    expect(readClickIds((key) => ({ gclid: 'Cj0KCQiA-abc_123', fbclid: 'x', li_fat_id: 'a b c d e f g h', ttclid: 'E.C.P.tt-1234' })[key])).toEqual({ gclid: 'Cj0KCQiA-abc_123', ttclid: 'E.C.P.tt-1234' });
    const tracking = readTracking({ page: 'https://lotus.example/offer?fbclid=IwAR1234abcd&utm_source=facebook', utm_source: 'facebook' });
    expect(tracking.clickIds).toEqual({ fbclid: 'IwAR1234abcd' });
    expect(readTracking({ gclid: 'TeSt-gclid-0001', page: 'not a url' }).clickIds).toEqual({ gclid: 'TeSt-gclid-0001' });
  });

  it('a lead came from a platform by its click id, its lead form or its UTM source', () => {
    expect(cameFrom({ clickIds: { gclid: 'abcdefgh1' }, adPlatform: null, utmSource: null }, 'google')).toBe(true);
    expect(cameFrom({ clickIds: { gclid: 'abcdefgh1' }, adPlatform: null, utmSource: null }, 'meta')).toBe(false);
    expect(cameFrom({ clickIds: {}, adPlatform: 'linkedin', utmSource: null }, 'linkedin')).toBe(true);
    expect(cameFrom({ clickIds: {}, adPlatform: null, utmSource: 'Instagram_Stories' }, 'meta')).toBe(true);
    expect(cameFrom({ clickIds: {}, adPlatform: null, utmSource: 'newsletter' }, 'google')).toBe(false);
  });

  it('consent (WD-177): nothing without profiling; each identifier with its own consent; the click id with profiling', () => {
    expect(conversionIdentity(person, consents('email', 'whatsapp'), STRICT_CONVERSION_RULE, 'meta', { fbclid: 'IwAR1234abcd' })).toEqual({ ok: false, reason: 'no_consent' });
    const email = conversionIdentity(person, consents('profiling', 'email'), STRICT_CONVERSION_RULE, 'google', {});
    expect(email).toEqual({ ok: true, identity: { emailHash: sha256('asha.rao@example.test'), phoneHash: null, phone2Hash: null, clickId: null }, matchedWith: ['email'] });
    const all = conversionIdentity(person, consents('profiling', 'email', 'sms'), STRICT_CONVERSION_RULE, 'meta', { fbclid: 'IwAR1234abcd' });
    expect(all).toMatchObject({ ok: true, identity: { phoneHash: sha256('919812345678'), clickId: 'IwAR1234abcd' }, matchedWith: ['email', 'phone', 'click_id'] });
    // Profiling only, and a click id: the click id goes alone.
    expect(conversionIdentity(person, consents('profiling'), STRICT_CONVERSION_RULE, 'linkedin', { li_fat_id: 'li-0123456789' })).toMatchObject({ ok: true, matchedWith: ['click_id'] });
    expect(conversionIdentity({ email: null, phone: null, whatsapp: null }, consents('profiling'), STRICT_CONVERSION_RULE, 'google', {})).toEqual({ ok: false, reason: 'no_identifier' });
    // MF4 (WD-184): the phone number without SMS consent is never sent; the WhatsApp number with WhatsApp consent is.
    const two = { email: null, phone: '+919876543212', whatsapp: '+971501234567' };
    const sent = conversionIdentity(two, consents('profiling', 'whatsapp'), STRICT_CONVERSION_RULE, 'meta', {});
    expect(sent).toMatchObject({ ok: true, identity: { phoneHash: sha256('971501234567'), phone2Hash: null }, matchedWith: ['phone'] });
    const both = conversionIdentity(two, consents('profiling', 'whatsapp', 'sms'), STRICT_CONVERSION_RULE, 'meta', {});
    expect(JSON.stringify(conversionPayload('meta', { externalId: 'act_1' }, [{ eventId: 'whin-a-lead', event: 'lead', occurredAt: new Date(), value: null, currency: null, identity: (both as unknown as { identity: never }).identity }]))).toContain(
      `"ph":["${sha256('919876543212')}","${sha256('971501234567')}"]`,
    );
  });

  it('each platform gets its own body, with hashes only and the event id for dedupe', () => {
    const identity = { emailHash: sha256('asha.rao@example.test'), phoneHash: sha256('+919812345678'), phone2Hash: null, clickId: 'Cj0-test-gclid' };
    const event = { eventId: conversionEventId('AAAAAAAA-1111-4111-8111-000000000001', 'won'), event: 'won' as const, occurredAt: new Date('2026-12-01T10:00:00Z'), value: '50000', currency: 'INR', identity };
    expect(event.eventId).toBe('whin-aaaaaaaa-1111-4111-8111-000000000001-won');
    expect(conversionEventId('a', 'paid', 'INV/001')).toBe('whin-a-paid-inv001');
    const google = JSON.stringify(conversionPayload('google', { externalId: '123-456-7890' }, [event]));
    expect(google).toContain('"transactionId":"whin-aaaaaaaa-1111-4111-8111-000000000001-won"');
    expect(google).toContain('"gclid":"Cj0-test-gclid"');
    expect(google).toContain('"accountId":"1234567890"');
    const meta = JSON.stringify(conversionPayload('meta', { externalId: 'act_1' }, [event]));
    expect(meta).toContain('"event_name":"ConvertedLead"');
    expect(meta).toContain('"action_source":"system_generated"');
    const linkedin = JSON.stringify(conversionPayload('linkedin', { externalId: 'urn:li:sponsoredAccount:1' }, [event]));
    expect(linkedin).toContain('SHA256_EMAIL');
    expect(linkedin).not.toContain(identity.phoneHash);
    for (const body of [google, meta, linkedin]) {
      expect(body).not.toContain('asha');
      expect(body).not.toContain('98123');
    }
  });

  it('retries: 5 min, 30 min, 2 h, 12 h, then it fails; a final code never retries', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(nextAttempt(1, now, 'temporary')!.getTime() - now.getTime()).toBe(5 * 60_000);
    expect(nextAttempt(4, now, 'rate_limited')!.getTime() - now.getTime()).toBe(720 * 60_000);
    expect(nextAttempt(5, now, 'temporary')).toBeNull();
    expect(nextAttempt(1, now, 'invalid_click_id')).toBeNull();
  });
});

describe('M13-04 pacing rules', () => {
  const caps = (remaining: number, days: number | null, line?: { remaining: number; days: number }) =>
    new Map<string, Cap>([
      ['c:1', { key: 'c:1', kind: 'campaign', label: 'Diwali offer', remainingCents: remaining * 100, daysLeft: days }],
      ...(line ? ([['l:1', { key: 'l:1', kind: 'line', label: 'Diwali offer', remainingCents: line.remaining * 100, daysLeft: line.days }]] as const) : []),
    ]);
  const campaign = (id: string, daily: number, avg: number, results: number, keys = ['c:1']): PacedCampaign => ({ id, name: id, active: true, dailyCents: daily * 100, avgSpendCents: avg * 100, results7: results, capKeys: keys });

  it('days left count today and the end day', () => {
    expect(daysLeft('2026-12-04', '2026-12-15')).toBe(12);
    expect(daysLeft('2026-12-04', '2026-12-01')).toBe(0);
    expect(daysLeft('2026-12-04', null)).toBeNull();
  });

  it('the hard rule: a raise must fit every cap with the other campaigns; lowering is always allowed', () => {
    const a = campaign('a', 1000, 950, 10);
    const b = campaign('b', 1000, 950, 5);
    const all = [a, b];
    // 10 days left, 25,000 left: b plans 10,000; a may plan up to 15,000 → 1,500 a day.
    expect(checkChange({ campaign: a, afterCents: 150_000, campaigns: all, caps: caps(25_000, 10), maxRaisePercent: 100 })).toMatchObject({ ok: true });
    expect(checkChange({ campaign: a, afterCents: 150_100, campaigns: all, caps: caps(25_000, 10), maxRaisePercent: 100 })).toEqual({ ok: false, code: 'ads_pacing_cap' });
    // The line cap is checked too.
    expect(checkChange({ campaign: campaign('a', 1000, 0, 0, ['c:1', 'l:1']), afterCents: 120_000, campaigns: all, caps: caps(99_000, 10, { remaining: 11_000, days: 10 }), maxRaisePercent: 50 })).toEqual({ ok: false, code: 'ads_pacing_cap' });
    expect(checkChange({ campaign: a, afterCents: 130_000, campaigns: all, caps: caps(99_000, 10), maxRaisePercent: 20 })).toEqual({ ok: false, code: 'ads_pacing_change_too_big' });
    expect(checkChange({ campaign: campaign('x', 1000, 0, 0, []), afterCents: 110_000, campaigns: all, caps: caps(99_000, 10), maxRaisePercent: 20 })).toEqual({ ok: false, code: 'ads_pacing_no_cap' });
    expect(checkChange({ campaign: a, afterCents: 110_000, campaigns: all, caps: caps(99_000, null), maxRaisePercent: 20 })).toEqual({ ok: false, code: 'ads_pacing_no_end' });
    expect(checkChange({ campaign: a, afterCents: 10_000, campaigns: all, caps: caps(0, 10), maxRaisePercent: 20 })).toEqual({ ok: true, cap: null });
  });

  it('suggests lowering what would break the cap, so the campaigns together fit exactly', () => {
    const list = [campaign('a', 3000, 3000, 10), campaign('b', 1000, 900, 2)];
    const out = suggest(list, caps(20_000, 10), 20);
    expect(out.map((item) => [item.adCampaignId, item.direction, item.afterCents / 100])).toEqual([
      ['a', 'lower', 1500],
      ['b', 'lower', 500],
    ]);
    expect(out[0]!.reasons[0]).toMatchObject({ code: 'pacing_over_campaign_budget', params: { remaining: '20000.00', days: 10 } });
    const planned = out.reduce((sum, item) => sum + item.afterCents * 10, 0);
    expect(planned).toBeLessThanOrEqual(20_000 * 100);
  });

  it('suggests raising budget-limited campaigns with results, best cost per result first, within the per-change percent and the room left', () => {
    const list = [campaign('cheap', 1000, 950, 20), campaign('dear', 1000, 950, 2), campaign('idle', 1000, 300, 5)];
    const out = suggest(list, caps(100_000, 10), 20);
    expect(out.map((item) => [item.adCampaignId, item.afterCents / 100])).toEqual([
      ['cheap', 1200],
      ['dear', 1200],
    ]);
    // Little room: only the best one gets a raise, and only what fits.
    const tight = suggest(list, caps(37_000, 10), 20);
    expect(tight.map((item) => [item.adCampaignId, item.afterCents / 100])).toEqual([['cheap', 1200]]);
    // No end date: never raised.
    expect(suggest(list, caps(100_000, null), 20)).toEqual([]);
  });

  it('MF2 (WD-186): an ended cap refuses every raise, and active campaigns on it are lowered to 0', () => {
    const a = campaign('a', 3960, 3960, 10);
    // ₹100 left, the end date passed (0 days): no raise, not even a small one or an undo (no per-change limit).
    expect(checkChange({ campaign: a, afterCents: 475_200, campaigns: [a], caps: caps(100, 0), maxRaisePercent: null })).toEqual({ ok: false, code: 'ads_pacing_ended' });
    expect(checkChange({ campaign: a, afterCents: 400_000, campaigns: [a], caps: caps(100, 0), maxRaisePercent: 20 })).toEqual({ ok: false, code: 'ads_pacing_ended' });
    // The line ended while the campaign runs on: the same.
    expect(checkChange({ campaign: campaign('a', 1000, 0, 0, ['c:1', 'l:1']), afterCents: 110_000, campaigns: [a], caps: caps(99_000, 10, { remaining: 99_000, days: 0 }), maxRaisePercent: 20 })).toEqual({ ok: false, code: 'ads_pacing_ended' });
    // Lowering stays allowed.
    expect(checkChange({ campaign: a, afterCents: 0, campaigns: [a], caps: caps(100, 0), maxRaisePercent: 20 })).toEqual({ ok: true, cap: null });
    const out = suggest([a, campaign('b', 1000, 950, 5), { ...campaign('c', 500, 0, 0), active: false }], caps(100, 0), 20);
    expect(out.map((item) => [item.adCampaignId, item.direction, item.afterCents])).toEqual([
      ['a', 'lower', 0],
      ['b', 'lower', 0],
    ]);
    expect(out[0]!.reasons[0]).toMatchObject({ code: 'pacing_cap_ended' });
  });

  it('CW7 (WD-186): planned days are the cap days, but never more than the campaign\'s own days left from its start', () => {
    // A line with 28 days and ₹14,000 left; the WHIN campaign ends in 12: planned 12 days, so no lowering.
    const short = { ...campaign('s', 1000, 0, 0, ['l:1']), ownDays: 12 };
    const lineOnly = new Map<string, Cap>([['l:1', { key: 'l:1', kind: 'line', label: 'Diwali offer', remainingCents: 14_000 * 100, daysLeft: 28 }]]);
    expect(suggest([short], lineOnly, 20)).toEqual([]);
    expect(checkChange({ campaign: short, afterCents: 110_000, campaigns: [short], caps: lineOnly, maxRaisePercent: 20 })).toMatchObject({ ok: true, cap: { plannedCents: 12 * 110_000 } });
    // Without its own days it is planned over the whole 28 and lowered.
    expect(suggest([campaign('s', 1000, 0, 0, ['l:1'])], lineOnly, 20).map((item) => item.afterCents)).toEqual([50_000]);
    // A campaign that has not started is planned over its own run (counted from its start), not the line's days.
    const later = { ...campaign('r', 1000, 0, 0, ['l:1']), ownDays: 31 };
    const longLine = new Map<string, Cap>([['l:1', { key: 'l:1', kind: 'line', label: 'Ramadan', remainingCents: 40_000 * 100, daysLeft: 106 }]]);
    expect(suggest([later], longLine, 20)).toEqual([]);
  });
});
