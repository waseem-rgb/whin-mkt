// M20-07: the live social adapters with recorded answers and no network — OAuth addresses, token
// exchange and refresh, the account lookup, the publish requests and how each network's errors map
// to "try again" or "stop"; the app keys come from the environment only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accountsAnswer, accountsRequest, appKeys, APP_KEY_ENV, authorizeUrl, instagramPublishRequest, sendLive, LIVE_NETWORKS, liveSocialCallsAllowed, publishAnswer, publishRequest, refreshRequest, tokenAnswer, tokenRequest, type Answer, type LiveNetwork } from './social-live.js';

const answers = JSON.parse(readFileSync(new URL('./fixtures/social-answers.json', import.meta.url), 'utf8')) as {
  token: Record<string, Answer>;
  accounts: Record<string, Answer>;
  publish: Record<string, Answer>;
};
const KEYS = { id: 'app-id-fixture', secret: 'app-secret-fixture' };
const REDIRECT = 'https://mkt.example/social/connect/callback';
const ACCOUNT = { externalId: '104000000000001', handle: 'lotushome', displayName: 'Lotus Home' };
const NOW = new Date('2026-12-11T10:00:00Z');

describe('live social adapters (M20-07)', () => {
  it('app keys come only from the environment, named per network; no network call under tests', async () => {
    expect(APP_KEY_ENV).toEqual({
      facebook: ['META_APP_ID', 'META_APP_SECRET'],
      instagram: ['META_APP_ID', 'META_APP_SECRET'],
      linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
      tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
      youtube: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    });
    expect(appKeys('tiktok', {})).toBeNull();
    expect(appKeys('tiktok', { TIKTOK_CLIENT_KEY: 'k', TIKTOK_CLIENT_SECRET: ' ' })).toBeNull();
    expect(appKeys('facebook', { META_APP_ID: ' 123 ', META_APP_SECRET: 'abc' })).toEqual({ id: '123', secret: 'abc' });
    expect(liveSocialCallsAllowed()).toBe(false);
    expect(LIVE_NETWORKS).not.toContain('x');
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    await expect(sendLive(tokenRequest('tiktok', KEYS, 'code', REDIRECT), fetcher)).rejects.toThrow(/SOCIAL_PROVIDER_LIVE/);
    expect(called).toBe(false);
  });

  it('builds each network’s consent address with the state, the redirect and its scopes', () => {
    const urls = Object.fromEntries(LIVE_NETWORKS.map((network) => [network, new URL(authorizeUrl(network, KEYS, 'state-1', REDIRECT))]));
    expect(urls.facebook!.origin + urls.facebook!.pathname).toBe('https://www.facebook.com/v21.0/dialog/oauth');
    expect(urls.facebook!.searchParams.get('scope')).toBe('pages_show_list,pages_read_engagement,pages_manage_posts');
    expect(urls.instagram!.searchParams.get('scope')).toContain('instagram_content_publish');
    expect(urls.linkedin!.searchParams.get('scope')).toBe('w_organization_social r_organization_social rw_organization_admin');
    expect(urls.tiktok!.searchParams.get('client_key')).toBe(KEYS.id);
    expect(urls.tiktok!.searchParams.get('scope')).toBe('user.info.basic,video.publish,video.upload');
    expect(urls.youtube!.searchParams.get('access_type')).toBe('offline');
    for (const url of Object.values(urls)) {
      expect(url.protocol).toBe('https:');
      expect(url.searchParams.get('state')).toBe('state-1');
      expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
      expect(url.toString()).not.toContain(KEYS.secret);
    }
  });

  it('exchanges the code and refreshes; refused answers give nothing', () => {
    const tiktok = tokenRequest('tiktok', KEYS, 'code-1', REDIRECT);
    expect(tiktok).toMatchObject({ method: 'POST', url: 'https://open.tiktokapis.com/v2/oauth/token/' });
    expect(new URLSearchParams(tiktok.body!).get('grant_type')).toBe('authorization_code');
    expect(new URL(tokenRequest('facebook', KEYS, 'code-1', REDIRECT).url).searchParams.get('code')).toBe('code-1');
    expect(new URLSearchParams(refreshRequest('youtube', KEYS, 'r-1').body!).get('grant_type')).toBe('refresh_token');
    expect(new URL(refreshRequest('instagram', KEYS, 't-1').url).searchParams.get('grant_type')).toBe('fb_exchange_token');

    const tokens = tokenAnswer('tiktok', answers.token.tiktok!, NOW)!;
    expect(tokens).toMatchObject({ accessToken: 'act.fixture', refreshToken: 'rft.fixture', openId: '-000fixtureOpenId', scopes: ['user.info.basic', 'video.publish', 'video.upload'] });
    expect(tokens.expiresAt.toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(tokenAnswer('facebook', answers.token.facebook!, NOW)).toMatchObject({ refreshToken: null, scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'] });
    expect(tokenAnswer('linkedin', answers.token.linkedin!, NOW)!.refreshToken).toBe('AQXfixtureRefresh');
    expect(tokenAnswer('youtube', answers.token.youtube!, NOW)!.scopes).toHaveLength(2);
    expect(tokenAnswer('tiktok', answers.token.tiktokRefused!, NOW)).toBeNull();
    expect(tokenAnswer('youtube', answers.token.youtubeRefused!, NOW)).toBeNull();
  });

  it('reads the accounts the token may post to', () => {
    expect(accountsRequest('facebook', 'tok').headers.Authorization).toBe('Bearer tok');
    expect(accountsAnswer('facebook', answers.accounts.facebook!)).toEqual([{ externalId: '104000000000001', handle: 'lotushome', displayName: 'Lotus Home', token: 'EAAGpageToken' }]);
    // A Page without an Instagram business account is left out.
    expect(accountsAnswer('instagram', answers.accounts.instagram!)).toEqual([{ externalId: '17841400000000001', handle: '@lotushome', displayName: 'Lotus Home', token: 'EAAGpageToken' }]);
    expect(accountsAnswer('linkedin', answers.accounts.linkedin!)[0]).toMatchObject({ externalId: 'urn:li:organization:2414183', handle: 'lotus-home' });
    expect(accountsAnswer('tiktok', answers.accounts.tiktok!)).toEqual([{ externalId: '-000fixtureOpenId', handle: '@lotushome', displayName: 'Lotus Home', token: null }]);
    expect(accountsAnswer('youtube', answers.accounts.youtube!)[0]).toMatchObject({ externalId: 'UCfixtureChannel0000000', handle: '@lotushome' });
    expect(accountsAnswer('youtube', { status: 401, headers: {}, body: '{}' })).toEqual([]);
  });

  it('builds the publish requests', () => {
    const post = { accessToken: 'tok', account: ACCOUNT, text: 'Diwali lights', title: 'Diwali', mediaUrls: [{ url: 'https://cdn.example/v.mp4', contentType: 'video/mp4' }] };
    const facebook = publishRequest('facebook', { ...post, mediaUrls: [] });
    expect(facebook.url).toBe('https://graph.facebook.com/v21.0/104000000000001/feed');
    expect(new URLSearchParams(facebook.body!).get('message')).toBe('Diwali lights');
    expect(new URLSearchParams(publishRequest('instagram', post).body!).get('media_type')).toBe('REELS');
    expect(instagramPublishRequest('tok', '1784', 'c-1').url).toBe('https://graph.facebook.com/v21.0/1784/media_publish');
    const linkedin = publishRequest('linkedin', { ...post, account: { ...ACCOUNT, externalId: 'urn:li:organization:2414183' } });
    expect(linkedin.headers['LinkedIn-Version']).toBe('202411');
    expect(JSON.parse(linkedin.body!)).toMatchObject({ author: 'urn:li:organization:2414183', commentary: 'Diwali lights', lifecycleState: 'PUBLISHED' });
    expect(JSON.parse(publishRequest('tiktok', post).body!)).toMatchObject({ source_info: { source: 'PULL_FROM_URL', video_url: 'https://cdn.example/v.mp4' } });
    const youtube = publishRequest('youtube', post);
    expect(youtube.url).toContain('uploadType=resumable');
    expect(JSON.parse(youtube.body!).snippet).toEqual({ title: 'Diwali', description: 'Diwali lights' });
  });

  it('maps answers to published, try again (rate limits, outages) or stop (refused, access gone)', () => {
    const outcome = (network: LiveNetwork, name: string) => {
      const result = publishAnswer(network, answers.publish[name]!, ACCOUNT);
      return result.ok ? `ok:${result.externalId}` : `${result.code}:${result.retry ? 'retry' : 'stop'}`;
    };
    expect(outcome('facebook', 'facebookOk')).toBe('ok:104000000000001_900000000000001');
    expect(outcome('facebook', 'facebookExpired')).toBe('token_expired:stop');
    expect(outcome('facebook', 'facebookRateLimited')).toBe('rate_limited:retry');
    expect(outcome('facebook', 'facebookTransient')).toBe('temporary:retry');
    expect(outcome('facebook', 'facebookRejected')).toBe('rejected:stop');
    expect(outcome('instagram', 'instagramContainer')).toBe('ok:17889455560000001');
    expect(outcome('linkedin', 'linkedinOk')).toBe('ok:urn:li:share:7100000000000000001');
    expect(outcome('linkedin', 'linkedinExpired')).toBe('token_expired:stop');
    expect(outcome('linkedin', 'linkedinThrottled')).toBe('rate_limited:retry');
    expect(outcome('linkedin', 'linkedinDuplicate')).toBe('rejected:stop');
    expect(outcome('tiktok', 'tiktokOk')).toBe('ok:v_pub_url~v2.123456789');
    expect(outcome('tiktok', 'tiktokSpam')).toBe('rate_limited:retry');
    expect(outcome('tiktok', 'tiktokTokenGone')).toBe('token_expired:stop');
    expect(outcome('tiktok', 'tiktokUnverifiedUrl')).toBe('rejected:stop');
    expect(outcome('youtube', 'youtubeUploadOpened')).toBe('ok:upload:xa298fixture');
    expect(outcome('youtube', 'youtubeQuota')).toBe('rate_limited:retry');
    expect(outcome('youtube', 'youtubeOutage')).toBe('temporary:retry');
    expect(outcome('youtube', 'youtubeForbidden')).toBe('rejected:stop');
    const published = publishAnswer('linkedin', answers.publish.linkedinOk!, ACCOUNT);
    expect(published.ok && published.url).toBe('https://www.linkedin.com/feed/update/urn:li:share:7100000000000000001/');
  });
});
