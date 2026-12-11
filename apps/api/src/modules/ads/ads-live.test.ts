// M20-08: the live ad-platform adapters with recorded answers and no network — OAuth addresses and
// token exchange, campaign insights (Google video campaigns shown as YouTube), daily budget changes,
// hashed customer-list uploads and conversions uploads, with errors mapped to try again or stop.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADS_KEY_ENV, adsAuthorizeUrl, adsKeys, adsTokenAnswer, adsTokenRequest, type Answer, audienceAnswer, audienceRequest, budgetAnswer, budgetRequest, conversionsAnswer, conversionsRequest, insightsAnswer, insightsRequest, liveAdsCallsAllowed } from './ads-live.js';
import { AD_PLATFORMS, sha256 } from './ads-rules.js';

const answers = JSON.parse(readFileSync(new URL('./fixtures/ads-answers.json', import.meta.url), 'utf8')) as Record<'token' | 'insights' | 'ok', Record<string, Answer>>;
const KEYS = { id: 'app-id', secret: 'app-secret', developerToken: 'dev-token' };
const REDIRECT = 'https://mkt.example/ads/connect/callback';
const NOW = new Date('2026-12-11T10:00:00Z');
const ACCOUNTS = { meta: { externalId: 'act_100000000001', currency: 'INR' }, google: { externalId: '123-456-7890', currency: 'INR' }, linkedin: { externalId: 'urn:li:sponsoredAccount:500000001', currency: 'INR' }, tiktok: { externalId: '7012345678901234567', currency: 'INR' } };

describe('live ad-platform adapters (M20-08)', () => {
  it('credentials come only from the environment; no live call under tests', () => {
    expect(ADS_KEY_ENV.google).toEqual(['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN']);
    expect(adsKeys('google', { GOOGLE_ADS_CLIENT_ID: 'a', GOOGLE_ADS_CLIENT_SECRET: 'b' })).toBeNull();
    expect(adsKeys('tiktok', { TIKTOK_ADS_APP_ID: '1', TIKTOK_ADS_SECRET: 's' })).toEqual({ id: '1', secret: 's' });
    expect(liveAdsCallsAllowed()).toBe(false);
  });

  it('builds the consent address and exchanges the code', () => {
    for (const platform of AD_PLATFORMS) {
      const url = new URL(adsAuthorizeUrl(platform, KEYS, 'st-1', REDIRECT));
      expect(url.protocol).toBe('https:');
      expect(url.searchParams.get('state')).toBe('st-1');
      expect(url.toString()).not.toContain(KEYS.secret);
    }
    expect(new URL(adsAuthorizeUrl('tiktok', KEYS, 'st-1', REDIRECT)).pathname).toBe('/portal/auth');
    expect(JSON.parse(adsTokenRequest('tiktok', KEYS, 'auth-1', REDIRECT).body!)).toEqual({ app_id: 'app-id', secret: 'app-secret', auth_code: 'auth-1' });
    expect(adsTokenAnswer('tiktok', answers.token.tiktok!, NOW)).toMatchObject({ accessToken: 'fixtureTikTokAdsToken', advertiserIds: ['7012345678901234567'], refreshToken: null });
    expect(adsTokenAnswer('google', answers.token.google!, NOW)!.refreshToken).toBe('1//fixture');
    expect(adsTokenAnswer('meta', answers.token.meta!, NOW)!.accessToken).toBe('EAABfixture');
    expect(adsTokenAnswer('tiktok', answers.token.tiktokRefused!, NOW)).toBeNull();
  });

  it('reads campaign results per day; Google video campaigns are YouTube', () => {
    expect(insightsRequest('google', 'tok', KEYS, ACCOUNTS.google, '2026-12-01', '2026-12-03')).toMatchObject({ url: 'https://googleads.googleapis.com/v18/customers/1234567890/googleAds:search', headers: { 'developer-token': 'dev-token' } });
    expect(insightsRequest('tiktok', 'tok', KEYS, ACCOUNTS.tiktok, '2026-12-01', '2026-12-03').headers['Access-Token']).toBe('tok');
    const meta = insightsAnswer('meta', answers.insights.meta!);
    expect(meta.ok && meta.campaigns).toEqual([expect.objectContaining({ externalId: '120200000000001', channel: null, days: [{ day: '2026-12-01', spendMinor: 312_055, impressions: 41_200, clicks: 610, results: 22 }, { day: '2026-12-02', spendMinor: 298_010, impressions: 39_800, clicks: 590, results: 19 }] })]);
    const google = insightsAnswer('google', answers.insights.google!);
    expect(google.ok && google.campaigns.map((c) => [c.name, c.channel, c.objective, c.dailyBudgetMinor, c.days[0]!.spendMinor])).toEqual([
      ['Search · Brand', null, 'SEARCH', 330_000, 295_012],
      ['Video · Diwali on YouTube', 'youtube', 'Video', 200_000, 180_000],
    ]);
    const linkedin = insightsAnswer('linkedin', answers.insights.linkedin!);
    expect(linkedin.ok && linkedin.campaigns[0]).toMatchObject({ externalId: '345678', days: [{ day: '2026-12-01', spendMinor: 81_240, results: 7 }] });
    const tiktok = insightsAnswer('tiktok', answers.insights.tiktok!);
    expect(tiktok.ok && tiktok.campaigns[0]).toMatchObject({ name: 'Spark ads · Festive reels', days: [{ day: '2026-12-01', spendMinor: 152_000, clicks: 1300, results: 17 }] });
  });

  it('maps errors to try again or stop', () => {
    const code = (platform: 'meta' | 'google' | 'linkedin' | 'tiktok', name: string) => {
      const result = insightsAnswer(platform, answers.insights[name]!);
      return result.ok ? 'ok' : `${result.code}:${result.retry ? 'retry' : 'stop'}`;
    };
    expect(code('meta', 'metaExpired')).toBe('token_expired:stop');
    expect(code('meta', 'metaThrottled')).toBe('rate_limited:retry');
    expect(code('google', 'googleQuota')).toBe('rate_limited:retry');
    expect(code('google', 'googleUnauthenticated')).toBe('token_expired:stop');
    expect(code('linkedin', 'linkedinOutage')).toBe('temporary:retry');
    expect(code('tiktok', 'tiktokTokenGone')).toBe('token_expired:stop');
    expect(code('tiktok', 'tiktokRateLimited')).toBe('rate_limited:retry');
    expect(code('tiktok', 'tiktokBadParam')).toBe('rejected:stop');
  });

  it('changes a daily budget', () => {
    expect(new URLSearchParams(budgetRequest('meta', 'tok', KEYS, ACCOUNTS.meta, { externalId: '1202' }, 450_000).body!).get('daily_budget')).toBe('450000');
    expect(JSON.parse(budgetRequest('google', 'tok', KEYS, ACCOUNTS.google, { externalId: '111', budgetId: '999' }, 450_000).body!).operations[0].update).toEqual({ resourceName: 'customers/1234567890/campaignBudgets/999', amountMicros: '4500000000' });
    expect(JSON.parse(budgetRequest('linkedin', 'tok', KEYS, ACCOUNTS.linkedin, { externalId: '345678' }, 450_000).body!).patch.$set.dailyBudget).toEqual({ amount: '4500.00', currencyCode: 'INR' });
    expect(JSON.parse(budgetRequest('tiktok', 'tok', KEYS, ACCOUNTS.tiktok, { externalId: '178' }, 450_000).body!).budget).toBe(4500);
    expect(budgetAnswer('google', answers.ok.google!).ok).toBe(true);
    expect(budgetAnswer('linkedin', answers.ok.linkedin!).ok).toBe(true);
    expect(budgetAnswer('tiktok', answers.insights.tiktokBadParam!)).toEqual({ ok: false, code: 'rejected', retry: false });
  });

  it('customer lists take only SHA-256 hashes', () => {
    const people = [{ email: sha256('asha@example.in'), phone: sha256('+919800000001') }, { email: null, phone: sha256('+919800000002') }];
    for (const platform of AD_PLATFORMS) {
      const built = audienceRequest(platform, 'tok', KEYS, ACCOUNTS[platform], 'aud-1', people);
      expect(built.body).not.toMatch(/asha@|\+91/);
    }
    expect(JSON.parse(audienceRequest('linkedin', 'tok', KEYS, ACCOUNTS.linkedin, 'seg-1', people).body!).elements).toHaveLength(1);
    expect(() => audienceRequest('meta', 'tok', KEYS, ACCOUNTS.meta, 'aud-1', [{ email: 'asha@example.in', phone: null }])).toThrow(/hashes/);
    expect(audienceAnswer('meta', answers.ok.meta!).ok).toBe(true);
  });

  it('uploads conversions through each platform’s own API', () => {
    const events = [{ eventId: 'e1', event: 'Lead', occurredAt: NOW, value: null, currency: null, emailHash: sha256('asha@example.in'), phoneHash: null, clickId: null }, { eventId: 'e2', event: 'Purchase', occurredAt: NOW, value: 4999, currency: 'INR', emailHash: null, phoneHash: sha256('+919800000001'), clickId: 'Cj0K-abc' }];
    const meta = JSON.parse(conversionsRequest('meta', 'tok', KEYS, { ...ACCOUNTS.meta, pixelId: '9001' }, events).body!);
    expect(meta.data[0]).toMatchObject({ event_name: 'Lead', event_id: 'e1', event_time: 1_796_983_200, action_source: 'system_generated' });
    const google = JSON.parse(conversionsRequest('google', 'tok', KEYS, ACCOUNTS.google, events).body!);
    expect(google.conversions[1]).toMatchObject({ gclid: 'Cj0K-abc', conversionDateTime: '2026-12-11 10:00:00+00:00', conversionValue: 4999, currencyCode: 'INR' });
    expect(conversionsRequest('linkedin', 'tok', KEYS, ACCOUNTS.linkedin, events).url).toBe('https://api.linkedin.com/rest/conversionEvents');
    expect(JSON.parse(conversionsRequest('tiktok', 'tok', KEYS, ACCOUNTS.tiktok, events).body!).data[1].user.ttclid).toBe('Cj0K-abc');
    expect(conversionsAnswer('google', answers.ok.googlePartial!)).toEqual({ ok: true, partialFailure: true });
    expect(conversionsAnswer('tiktok', answers.ok.tiktok!)).toEqual({ ok: true, partialFailure: false });
  });
});
