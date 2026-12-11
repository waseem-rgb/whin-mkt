// M13-01, M13-02 rules with no database: hashing and normalisation, the consent rule for audiences,
// the audience diff, the sync window, the hand-entered spend rule, the mock providers and the
// shared mock OAuth signer.
import { describe, expect, it } from 'vitest';
import { MockCodeSigner, hashOAuthState, plausibleOAuthState } from '../integrations/mock-oauth.js';
import { MOCK_BILLING_PREFIX, mockAdAccounts, adsMockKey } from './ads-mock-data.js';
import { mockAdsProviders } from './ads-providers.js';
import { AD_PLATFORMS as LEAD_PLATFORMS } from '../leads/ad-lead-providers.js';
import { AD_PLATFORMS, addDays, amountOf, audienceDiff, eligibility, localDayHour, normaliseAdEmail, normaliseAdPhone, PLATFORM_RULES, sha256, STRICT_AUDIENCE_RULE, syncWindow, vendorIsPlatform } from './ads-rules.js';

const KEY = 'a-test-integrations-key-of-at-least-32-chars';
const consents = (entries: Record<string, 'given' | 'withdrawn' | 'objected'>) => new Map(Object.entries(entries));

describe('ads rules (M13-01, M13-02)', () => {
  it('normalises identifiers the platforms’ way before hashing', () => {
    expect(normaliseAdEmail('  Priya.Sharma@Example.TEST ')).toBe('priya.sharma@example.test');
    expect(normaliseAdEmail('not an email')).toBeNull();
    expect(normaliseAdPhone('+91 98200 12345', 'google')).toBe('+919820012345');
    expect(normaliseAdPhone('+91 98200 12345', 'meta')).toBe('919820012345');
    expect(normaliseAdPhone('12', 'meta')).toBeNull();
    expect(sha256('priya.sharma@example.test')).toMatch(/^[0-9a-f]{64}$/);
    // The published SHA-256 of "test@example.com" (a check that we hash the plain normalised text).
    expect(sha256('test@example.com')).toBe('973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b');
  });

  it('eligibility follows the pack rule: profiling for everyone, each identifier needs its own consent', () => {
    const contact = { email: 'A@Example.test', phone: '+919820012345', whatsapp: null };
    // No profiling consent: nobody is sent.
    expect(eligibility(contact, consents({ email: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: false, reason: 'no_consent' });
    // Profiling and email: only the email hash.
    const emailOnly = eligibility(contact, consents({ profiling: 'given', email: 'given' }), STRICT_AUDIENCE_RULE, 'meta');
    expect(emailOnly).toEqual({ ok: true, hashes: { emailHash: sha256('a@example.test'), phoneHash: null, phone2Hash: null } });
    // Profiling and WhatsApp: only the phone hash, in Meta's format (digits only).
    expect(eligibility(contact, consents({ profiling: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: true, hashes: { emailHash: null, phoneHash: sha256('919820012345'), phone2Hash: null } });
    // Google keeps the "+".
    expect(eligibility(contact, consents({ profiling: 'given', sms: 'given' }), STRICT_AUDIENCE_RULE, 'google')).toEqual({ ok: true, hashes: { emailHash: null, phoneHash: sha256('+919820012345'), phone2Hash: null } });
    // LinkedIn takes emails only: a phone-only consent is not enough.
    expect(eligibility(contact, consents({ profiling: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'linkedin')).toEqual({ ok: false, reason: 'no_consent' });
    // Withdrawn or objected never counts.
    expect(eligibility(contact, consents({ profiling: 'withdrawn', email: 'given' }), STRICT_AUDIENCE_RULE, 'meta').ok).toBe(false);
    expect(eligibility(contact, consents({ profiling: 'given', email: 'objected' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: false, reason: 'no_consent' });
    // No identifier at all.
    expect(eligibility({ email: null, phone: null, whatsapp: null }, consents({ profiling: 'given', email: 'given' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: false, reason: 'no_identifier' });
    // Never a plain identifier in the answer.
    expect(JSON.stringify(emailOnly)).not.toContain('example');
  });

  it('MF4 (WD-184): each number goes only with its own channel consent; both when both; never one without it', () => {
    // Phone (SMS number) and a different WhatsApp number; consent for WhatsApp only.
    const two = { email: null, phone: '+919876543212', whatsapp: '+971501234567' };
    const whatsappOnly = eligibility(two, consents({ profiling: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'meta');
    expect(whatsappOnly).toEqual({ ok: true, hashes: { emailHash: null, phoneHash: sha256('971501234567'), phone2Hash: null } });
    expect(JSON.stringify(whatsappOnly)).not.toContain(sha256('919876543212'));
    // SMS only: the phone number, never the WhatsApp number.
    expect(eligibility(two, consents({ profiling: 'given', sms: 'given' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: true, hashes: { emailHash: null, phoneHash: sha256('919876543212'), phone2Hash: null } });
    // Both: both numbers.
    expect(eligibility(two, consents({ profiling: 'given', sms: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'google')).toEqual({
      ok: true,
      hashes: { emailHash: null, phoneHash: sha256('+919876543212'), phone2Hash: sha256('+971501234567') },
    });
    // The same number with both consents: one hash.
    const same = { email: null, phone: '+919876543212', whatsapp: '+919876543212' };
    expect(eligibility(same, consents({ profiling: 'given', sms: 'given', whatsapp: 'given' }), STRICT_AUDIENCE_RULE, 'meta')).toEqual({ ok: true, hashes: { emailHash: null, phoneHash: sha256('919876543212'), phone2Hash: null } });
    // A pack that lets only WhatsApp stand for the phone: SMS consent sends nothing.
    const whatsappRule = { requires: ['profiling'], identifiers: { email: ['email'], phone: ['whatsapp'] } };
    expect(eligibility(two, consents({ profiling: 'given', sms: 'given' }), whatsappRule, 'meta')).toEqual({ ok: false, reason: 'no_consent' });
    // Moving a number between the fields is not a change of who is sent.
    const before = { emailHash: null, phoneHash: 'p', phone2Hash: 'w' };
    expect(audienceDiff(new Map([['a', before]]), new Map([['a', { emailHash: null, phoneHash: 'w', phone2Hash: null }]])).replace).toHaveLength(1);
  });

  it('the audience diff adds, removes and replaces by contact', () => {
    const h = (e: string | null, p: string | null = null) => ({ emailHash: e, phoneHash: p, phone2Hash: null });
    const current = new Map([['a', h('1')], ['b', h('2')], ['c', h('3', '4')]]);
    const wanted = new Map([['a', h('1')], ['c', h('3')], ['d', h('5')]]);
    const diff = audienceDiff(current, wanted);
    expect(diff.add.map((item) => item.contactId)).toEqual(['d']);
    expect(diff.remove.map((item) => item.contactId)).toEqual(['b']);
    expect(diff.replace).toEqual([{ contactId: 'c', before: h('3', '4'), after: h('3') }]);
  });

  it('sync window: 30 days the first time, then the last 7 again, always up to yesterday', () => {
    expect(syncWindow('2026-12-04', null)).toEqual({ from: '2026-11-04', to: '2026-12-03' });
    expect(syncWindow('2026-12-04', '2026-12-02')).toEqual({ from: '2026-11-27', to: '2026-12-03' });
    // MF5 (WD-185): after an outage, from the day after the last good day (at most 90 days back).
    expect(syncWindow('2026-12-04', '2026-11-10')).toEqual({ from: '2026-11-11', to: '2026-12-03' });
    expect(syncWindow('2026-12-04', '2026-01-01')).toEqual({ from: '2026-09-05', to: '2026-12-03' });
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(localDayHour(new Date('2026-12-03T20:00:00Z'), 'Asia/Kolkata')).toEqual({ day: '2026-12-04', hour: 1 });
    expect(localDayHour(new Date('2026-12-03T20:00:00Z'), 'Asia/Dubai')).toEqual({ day: '2026-12-04', hour: 0 });
    expect(amountOf(123456)).toBe('1234.56');
    expect(amountOf(5)).toBe('0.05');
  });

  it('a hand-entered vendor names the platform', () => {
    expect(vendorIsPlatform('Google India Pvt Ltd (Ads)', 'google')).toBe(true);
    expect(vendorIsPlatform('Meta Platforms Ireland', 'meta')).toBe(true);
    expect(vendorIsPlatform('Facebook ads card spend', 'meta')).toBe(true);
    expect(vendorIsPlatform('Print & signage vendor', 'meta')).toBe(false);
    expect(vendorIsPlatform('LinkedIn Singapore', 'google')).toBe(false);
  });

  it('the ad platforms are the lead forms\' platforms', () => {
    // M20-08: TikTok Ads has no lead forms.
    expect([...AD_PLATFORMS]).toEqual([...LEAD_PLATFORMS, 'tiktok']);
  });

  it('platform support for look-alikes is modelled per platform', () => {
    expect(PLATFORM_RULES.meta.lookalike?.kind).toBe('lookalike');
    expect(PLATFORM_RULES.google.lookalike?.kind).toBe('similar');
    expect(PLATFORM_RULES.linkedin.lookalike?.kind).toBe('predictive');
    expect(PLATFORM_RULES.linkedin.identifiers).toEqual(['email']);
  });
});

describe('ads mock providers', () => {
  const providers = mockAdsProviders(KEY, 'http://localhost:3220');
  const now = new Date('2026-12-04T06:30:00Z');

  it('OAuth: a signed code works once for its state, never for another platform or state, and not after 10 minutes', () => {
    const code = providers.meta.issueCode('state-aaaaaaaaaaaaaaaaaaaaaa', { hint: 'Lotus Home', currency: 'INR' }, now);
    expect(providers.meta.exchangeCode(code, 'state-aaaaaaaaaaaaaaaaaaaaaa', now)?.login).toEqual({ hint: 'Lotus Home', currency: 'INR' });
    expect(providers.meta.exchangeCode(code, 'state-bbbbbbbbbbbbbbbbbbbbbb', now)).toBeNull();
    expect(providers.google.exchangeCode(code, 'state-aaaaaaaaaaaaaaaaaaaaaa', now)).toBeNull();
    expect(providers.meta.exchangeCode(code, 'state-aaaaaaaaaaaaaaaaaaaaaa', new Date(now.getTime() + 11 * 60_000))).toBeNull();
    expect(providers.meta.exchangeCode(`${code.split('.')[0]}.forged`, 'state-aaaaaaaaaaaaaaaaaaaaaa', now)).toBeNull();
    expect(providers.meta.authorizeUrl({ state: 's', redirectUri: 'http://localhost:3220/ads/connect/callback' })).toMatch(/^http:\/\/localhost:3220\/ads-mock\/meta\/authorize\?/);
  });

  it('the shared signer keeps the M12 social code format', () => {
    const signer = new MockCodeSigner(Buffer.from('k'), 'instagram');
    const code = signer.issue('s'.repeat(30), { externalId: '1' }, now);
    expect(signer.read(code, 's'.repeat(30), now)).toEqual({ externalId: '1' });
    expect(hashOAuthState('x')).toMatch(/^[0-9a-f]{64}$/);
    expect(plausibleOAuthState('short')).toBe(false);
  });

  it('account picker: steady sample accounts per brand; one LinkedIn account fails with a billing problem', () => {
    const google = mockAdAccounts(adsMockKey(KEY), 'google', 'Lotus Home', 'INR');
    expect(google.map((one) => one.currency)).toEqual(['INR', 'INR', 'USD', 'INR']);
    expect(google[0]!.externalId).toMatch(/^\d{3}-\d{3}-\d{4}$/);
    expect(mockAdAccounts(adsMockKey(KEY), 'google', 'Lotus Home', 'INR')).toEqual(google);
    const linkedin = mockAdAccounts(adsMockKey(KEY), 'linkedin', 'Lotus Home', 'INR');
    expect(linkedin[1]!.externalId.startsWith(MOCK_BILLING_PREFIX)).toBe(true);
    const token = providers.linkedin.exchangeCode(providers.linkedin.issueCode('state-cccccccccccccccccccccc', { hint: 'Lotus Home', currency: 'INR' }, now), 'state-cccccccccccccccccccccc', now)!.tokens.accessToken;
    expect(providers.linkedin.campaigns(token, linkedin[1]!, '2026-11-20', '2026-12-03')).toEqual({ ok: false, code: 'billing_issue' });
    const answer = providers.linkedin.campaigns(token, linkedin[0]!, '2026-11-20', '2026-12-03');
    expect(answer.ok && answer.campaigns[0]!.days).toHaveLength(14);
    // A token of another platform is refused (the account then needs reconnecting).
    expect(providers.google.campaigns(token, google[0]!, '2026-12-01', '2026-12-03')).toEqual({ ok: false, code: 'token_expired' });
  });

  it('campaign days are the same for the same day; a paused campaign spends nothing; a report error has no days', () => {
    const token = providers.meta.exchangeCode(providers.meta.issueCode('state-dddddddddddddddddddddd', { hint: 'Lotus Home', currency: 'INR' }, now), 'state-dddddddddddddddddddddd', now)!.tokens.accessToken;
    const account = mockAdAccounts(adsMockKey(KEY), 'meta', 'Lotus Home', 'INR')[0]!;
    const one = providers.meta.campaigns(token, account, '2026-11-01', '2026-11-30');
    const two = providers.meta.campaigns(token, account, '2026-11-15', '2026-11-15');
    if (!one.ok || !two.ok) throw new Error('expected campaigns');
    expect(one.campaigns[0]!.days.find((day) => day.day === '2026-11-15')).toEqual(two.campaigns[0]!.days[0]);
    expect(one.campaigns.find((campaign) => campaign.status === 'paused')!.days.every((day) => day.spendMinor === 0)).toBe(true);
    const googleToken = providers.google.exchangeCode(providers.google.issueCode('state-eeeeeeeeeeeeeeeeeeeeee', { hint: 'Lotus Home', currency: 'INR' }, now), 'state-eeeeeeeeeeeeeeeeeeeeee', now)!.tokens.accessToken;
    const google = providers.google.campaigns(googleToken, mockAdAccounts(adsMockKey(KEY), 'google', 'Lotus Home', 'INR')[0]!, '2026-11-01', '2026-11-03');
    expect(google.ok && google.campaigns.find((campaign) => campaign.error)).toMatchObject({ error: 'report_not_ready', days: [] });
  });

  it('audiences take hashes only; look-alikes where supported, with a minimum size', () => {
    const token = providers.meta.exchangeCode(providers.meta.issueCode('state-ffffffffffffffffffffff', { hint: 'Lotus Home', currency: 'INR' }, now), 'state-ffffffffffffffffffffff', now)!.tokens.accessToken;
    const made = providers.meta.createAudience(token, { externalId: 'act_1' }, 'Test', now);
    if (!made.ok) throw new Error('expected an audience');
    expect(providers.meta.addMembers(token, made.audienceId, ['someone@example.test'], now)).toEqual({ ok: false, code: 'temporary' });
    expect(providers.meta.addMembers(token, made.audienceId, [sha256('a@example.test')], now)).toEqual({ ok: true, size: 1 });
    expect(providers.meta.createAudience(token, { externalId: 'act_1' }, 'Test #noterms', now)).toEqual({ ok: false, code: 'terms_not_accepted' });
    expect(providers.meta.createLookalike(token, { externalId: 'act_1' }, { sourceAudienceId: made.audienceId, sourceSize: 2, country: 'IN', percent: 1, name: 'x' }, now)).toEqual({ ok: false, code: 'source_too_small' });
    expect(providers.meta.createLookalike(token, { externalId: 'act_1' }, { sourceAudienceId: made.audienceId, sourceSize: 50, country: 'IN', percent: 11, name: 'x' }, now)).toEqual({ ok: false, code: 'not_supported' });
    const lookalike = providers.meta.createLookalike(token, { externalId: 'act_1' }, { sourceAudienceId: made.audienceId, sourceSize: 50, country: 'IN', percent: 1, name: 'x' }, now);
    expect(lookalike.ok && lookalike.size).toBe(4_500_000);
    expect(providers.meta.calls.map((call) => call.call)).toEqual(['create', 'add', 'lookalike']);
  });
});
