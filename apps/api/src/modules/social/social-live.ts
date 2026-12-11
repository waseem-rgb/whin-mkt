// M20-07: the live social networks — Facebook Pages and Instagram (Meta Graph API v21.0), LinkedIn
// Posts (REST, version 202411), TikTok Content Posting (v2) and YouTube Data API v3. Each builds its
// OAuth address, token exchange and refresh, the account lookup and the publish request, and reads
// the answers, mapping errors to "retry" or "stop". Nothing here calls a network: the caller sends
// the request (pinned, live switches on) and tests use recorded answers. X has no live adapter.
import type { Network } from './social-networks.js';
import type { ProviderAccount, PublishResult, TokenSet } from './social-providers.js';

export const LIVE_NETWORKS = ['facebook', 'instagram', 'linkedin', 'tiktok', 'youtube'] as const;
export type LiveNetwork = (typeof LIVE_NETWORKS)[number];
export const isLiveNetwork = (network: Network): network is LiveNetwork => (LIVE_NETWORKS as readonly string[]).includes(network);

export type AppKeys = { id: string; secret: string };
export type Built = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string | null };
export type Answer = { status: number; headers: Record<string, string>; body: string };

/** The server's developer-app keys per network (environment only, never in git; WD-312). */
export const APP_KEY_ENV: Record<LiveNetwork, [string, string]> = {
  facebook: ['META_APP_ID', 'META_APP_SECRET'],
  instagram: ['META_APP_ID', 'META_APP_SECRET'],
  linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
  youtube: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
};
export function appKeys(network: LiveNetwork, env: Record<string, string | undefined> = process.env): AppKeys | null {
  const [id, secret] = APP_KEY_ENV[network];
  return env[id]?.trim() && env[secret]?.trim() ? { id: env[id]!.trim(), secret: env[secret]!.trim() } : null;
}
/** Live network calls are made only with SOCIAL_PROVIDER_LIVE=on, never under tests. */
export function liveSocialCallsAllowed(): boolean {
  return process.env.SOCIAL_PROVIDER_LIVE === 'on' && process.env.NODE_ENV !== 'test' && !process.env.VITEST;
}

/** Why a live version stopped before any network was called (shown on the post). */
export type LivePublishStop = 'live_off' | 'media_not_built';

/** Sends one built request (only with the live switch on; 15 seconds at most; no redirects followed). */
export async function sendLive(built: Built, fetcher: typeof fetch = fetch): Promise<Answer> {
  if (!liveSocialCallsAllowed()) throw new Error('Live social calls are off (SOCIAL_PROVIDER_LIVE)');
  const response = await fetcher(built.url, { method: built.method, headers: built.headers, body: built.body ?? undefined, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: (await response.text()).slice(0, 200_000) };
}

const GRAPH = 'https://graph.facebook.com/v21.0';
const LINKEDIN_VERSION = '202411';
export const LIVE_SCOPES: Record<LiveNetwork, string[]> = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  instagram: ['instagram_basic', 'instagram_content_publish', 'pages_show_list'],
  linkedin: ['w_organization_social', 'r_organization_social', 'rw_organization_admin'],
  tiktok: ['user.info.basic', 'video.publish', 'video.upload'],
  youtube: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
};

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const JSON_TYPE = { 'Content-Type': 'application/json' };

/** Where the person is sent to agree. */
export function authorizeUrl(network: LiveNetwork, keys: AppKeys, state: string, redirectUri: string): string {
  const scope = LIVE_SCOPES[network];
  switch (network) {
    case 'facebook':
    case 'instagram':
      return `https://www.facebook.com/v21.0/dialog/oauth?${form({ client_id: keys.id, redirect_uri: redirectUri, state, scope: scope.join(','), response_type: 'code' })}`;
    case 'linkedin':
      return `https://www.linkedin.com/oauth/v2/authorization?${form({ response_type: 'code', client_id: keys.id, redirect_uri: redirectUri, state, scope: scope.join(' ') })}`;
    case 'tiktok':
      return `https://www.tiktok.com/v2/auth/authorize/?${form({ client_key: keys.id, response_type: 'code', scope: scope.join(','), redirect_uri: redirectUri, state })}`;
    case 'youtube':
      return `https://accounts.google.com/o/oauth2/v2/auth?${form({ client_id: keys.id, redirect_uri: redirectUri, response_type: 'code', scope: scope.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })}`;
  }
}

/** Code → tokens. */
export function tokenRequest(network: LiveNetwork, keys: AppKeys, code: string, redirectUri: string): Built {
  switch (network) {
    case 'facebook':
    case 'instagram':
      return { method: 'GET', url: `${GRAPH}/oauth/access_token?${form({ client_id: keys.id, client_secret: keys.secret, redirect_uri: redirectUri, code })}`, headers: {}, body: null };
    case 'linkedin':
      return { method: 'POST', url: 'https://www.linkedin.com/oauth/v2/accessToken', headers: FORM, body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: keys.id, client_secret: keys.secret }) };
    case 'tiktok':
      return { method: 'POST', url: 'https://open.tiktokapis.com/v2/oauth/token/', headers: FORM, body: form({ client_key: keys.id, client_secret: keys.secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }) };
    case 'youtube':
      return { method: 'POST', url: 'https://oauth2.googleapis.com/token', headers: FORM, body: form({ code, client_id: keys.id, client_secret: keys.secret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) };
  }
}

/** Meta: a short-lived user token → a long-lived one (60 days); the others refresh with their refresh token. */
export function refreshRequest(network: LiveNetwork, keys: AppKeys, token: string): Built {
  switch (network) {
    case 'facebook':
    case 'instagram':
      return { method: 'GET', url: `${GRAPH}/oauth/access_token?${form({ grant_type: 'fb_exchange_token', client_id: keys.id, client_secret: keys.secret, fb_exchange_token: token })}`, headers: {}, body: null };
    case 'linkedin':
      return { method: 'POST', url: 'https://www.linkedin.com/oauth/v2/accessToken', headers: FORM, body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: keys.id, client_secret: keys.secret }) };
    case 'tiktok':
      return { method: 'POST', url: 'https://open.tiktokapis.com/v2/oauth/token/', headers: FORM, body: form({ client_key: keys.id, client_secret: keys.secret, grant_type: 'refresh_token', refresh_token: token }) };
    case 'youtube':
      return { method: 'POST', url: 'https://oauth2.googleapis.com/token', headers: FORM, body: form({ client_id: keys.id, client_secret: keys.secret, refresh_token: token, grant_type: 'refresh_token' }) };
  }
}

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const json = JSON.parse(text) as unknown;
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** A token answer → tokens (TikTok nests nothing; its errors come as { error }). Null when refused. */
export function tokenAnswer(network: LiveNetwork, answer: Answer, now: Date): (TokenSet & { openId: string | null }) | null {
  const json = parse(answer.body);
  if (answer.status >= 300 || !json || typeof json.access_token !== 'string' || json.error) return null;
  const seconds = typeof json.expires_in === 'number' ? json.expires_in : network === 'facebook' || network === 'instagram' ? 60 * 86_400 : 3_600;
  const scopes = typeof json.scope === 'string' ? json.scope.split(/[ ,]+/).filter(Boolean) : LIVE_SCOPES[network];
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : null,
    expiresAt: new Date(now.getTime() + seconds * 1000),
    scopes,
    openId: typeof json.open_id === 'string' ? json.open_id : null,
  };
}

/** The accounts the token can post to: Pages (Facebook), the Instagram business account of a Page, the person (LinkedIn), the TikTok user, the YouTube channel. */
export function accountsRequest(network: LiveNetwork, accessToken: string): Built {
  const bearer = { Authorization: `Bearer ${accessToken}` };
  switch (network) {
    case 'facebook':
      return { method: 'GET', url: `${GRAPH}/me/accounts?${form({ fields: 'id,name,username,access_token', limit: '25' })}`, headers: bearer, body: null };
    case 'instagram':
      return { method: 'GET', url: `${GRAPH}/me/accounts?${form({ fields: 'id,name,access_token,instagram_business_account{id,username,name}', limit: '25' })}`, headers: bearer, body: null };
    case 'linkedin':
      return { method: 'GET', url: 'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&projection=(elements*(organization~(id,localizedName,vanityName)))', headers: { ...bearer, 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' }, body: null };
    case 'tiktok':
      return { method: 'GET', url: 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username', headers: bearer, body: null };
    case 'youtube':
      return { method: 'GET', url: 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', headers: bearer, body: null };
  }
}

/** Each account with its own token where the network gives one (a Facebook Page's token). */
export function accountsAnswer(network: LiveNetwork, answer: Answer): (ProviderAccount & { token: string | null })[] {
  const json = parse(answer.body);
  if (answer.status >= 300 || !json) return [];
  const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
  switch (network) {
    case 'facebook':
      return list(json.data).map((page) => ({ externalId: String(page.id), handle: String(page.username ?? page.id), displayName: String(page.name ?? ''), token: typeof page.access_token === 'string' ? page.access_token : null }));
    case 'instagram':
      return list(json.data)
        .filter((page) => page.instagram_business_account)
        .map((page) => {
          const ig = page.instagram_business_account as Record<string, unknown>;
          return { externalId: String(ig.id), handle: `@${String(ig.username ?? ig.id)}`, displayName: String(ig.name ?? page.name ?? ''), token: typeof page.access_token === 'string' ? page.access_token : null };
        });
    case 'linkedin':
      return list(json.elements).map((item) => {
        const org = (item['organization~'] ?? {}) as Record<string, unknown>;
        return { externalId: `urn:li:organization:${String(org.id)}`, handle: String(org.vanityName ?? org.id), displayName: String(org.localizedName ?? ''), token: null };
      });
    case 'tiktok': {
      const user = ((json.data as Record<string, unknown> | undefined)?.user ?? {}) as Record<string, unknown>;
      return user.open_id ? [{ externalId: String(user.open_id), handle: `@${String(user.username ?? user.open_id)}`, displayName: String(user.display_name ?? ''), token: null }] : [];
    }
    case 'youtube':
      return list(json.items).map((item) => {
        const snippet = (item.snippet ?? {}) as Record<string, unknown>;
        return { externalId: String(item.id), handle: String(snippet.customUrl ?? item.id), displayName: String(snippet.title ?? ''), token: null };
      });
  }
}

export type LivePost = { accessToken: string; account: ProviderAccount; text: string; title: string | null; mediaUrls: { url: string; contentType: string }[] };

/**
 * The publish request. Facebook and LinkedIn post text (and a link); Instagram, TikTok and YouTube
 * need a video or photo at a public https address (Instagram: create the container, then publish it;
 * TikTok: pull from the address; YouTube: a resumable upload is started).
 */
export function publishRequest(network: LiveNetwork, post: LivePost): Built {
  const bearer = { Authorization: `Bearer ${post.accessToken}` };
  const video = post.mediaUrls.find((item) => item.contentType.startsWith('video/'));
  const image = post.mediaUrls.find((item) => item.contentType.startsWith('image/'));
  switch (network) {
    case 'facebook':
      return { method: 'POST', url: `${GRAPH}/${encodeURIComponent(post.account.externalId)}/feed`, headers: { ...bearer, ...FORM }, body: form({ message: post.text }) };
    case 'instagram':
      return {
        method: 'POST',
        url: `${GRAPH}/${encodeURIComponent(post.account.externalId)}/media`,
        headers: { ...bearer, ...FORM },
        body: form(video ? { media_type: 'REELS', video_url: video.url, caption: post.text } : { image_url: image?.url ?? '', caption: post.text }),
      };
    case 'linkedin':
      return {
        method: 'POST',
        url: 'https://api.linkedin.com/rest/posts',
        headers: { ...bearer, ...JSON_TYPE, 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' },
        body: JSON.stringify({ author: post.account.externalId, commentary: post.text, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }),
      };
    case 'tiktok':
      return {
        method: 'POST',
        url: 'https://open.tiktokapis.com/v2/post/publish/video/init/',
        headers: { ...bearer, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ post_info: { title: post.text, privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: false }, source_info: { source: 'PULL_FROM_URL', video_url: video?.url ?? '' } }),
      };
    case 'youtube':
      return {
        method: 'POST',
        url: 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        headers: { ...bearer, ...JSON_TYPE, 'X-Upload-Content-Type': video?.contentType ?? 'video/mp4' },
        body: JSON.stringify({ snippet: { title: post.title ?? '', description: post.text }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } }),
      };
  }
}

/** Instagram's second step: publish the container. */
export function instagramPublishRequest(accessToken: string, accountId: string, creationId: string): Built {
  return { method: 'POST', url: `${GRAPH}/${encodeURIComponent(accountId)}/media_publish`, headers: { Authorization: `Bearer ${accessToken}`, ...FORM }, body: form({ creation_id: creationId }) };
}

const POST_URL: Record<LiveNetwork, (account: ProviderAccount, id: string) => string> = {
  facebook: (_account, id) => `https://www.facebook.com/${id}`,
  instagram: (account) => `https://www.instagram.com/${account.handle.replace(/^@/, '')}/`,
  linkedin: (_account, id) => `https://www.linkedin.com/feed/update/${id}/`,
  tiktok: (account) => `https://www.tiktok.com/${account.handle.startsWith('@') ? account.handle : `@${account.handle}`}`,
  youtube: (_account, id) => `https://www.youtube.com/watch?v=${id}`,
};

/** The network's answer → published, or an error marked retry (rate limits, outages) or stop (refused, token gone). */
export function publishAnswer(network: LiveNetwork, answer: Answer, account: ProviderAccount): PublishResult {
  const json = parse(answer.body) ?? {};
  const error = (json.error ?? {}) as Record<string, unknown>;
  if (network === 'facebook' || network === 'instagram') {
    const code = Number(error.code ?? 0);
    if (answer.status < 300 && typeof json.id === 'string') return { ok: true, externalId: json.id, url: POST_URL[network](account, json.id), metrics: { reach: 0, engagement: 0 } };
    if (code === 190 || code === 102) return { ok: false, code: 'token_expired', retry: false };
    if ([4, 17, 32, 613, 80001].includes(code)) return { ok: false, code: 'rate_limited', retry: true };
    if (code === 1 || code === 2 || answer.status >= 500 || error.is_transient === true) return { ok: false, code: 'temporary', retry: true };
    return { ok: false, code: 'rejected', retry: false };
  }
  if (network === 'tiktok') {
    const data = (json.data ?? {}) as Record<string, unknown>;
    const errorCode = String(error.code ?? 'ok');
    if (answer.status < 300 && errorCode === 'ok' && typeof data.publish_id === 'string') return { ok: true, externalId: data.publish_id, url: POST_URL.tiktok(account, data.publish_id), metrics: { reach: 0, engagement: 0 } };
    if (errorCode === 'access_token_invalid' || errorCode === 'scope_not_authorized') return { ok: false, code: 'token_expired', retry: false };
    if (errorCode === 'rate_limit_exceeded' || errorCode === 'spam_risk_too_many_posts' || answer.status === 429) return { ok: false, code: 'rate_limited', retry: true };
    if (answer.status >= 500 || errorCode === 'internal_error') return { ok: false, code: 'temporary', retry: true };
    return { ok: false, code: 'rejected', retry: false };
  }
  if (answer.status === 401) return { ok: false, code: 'token_expired', retry: false };
  if (answer.status === 429) return { ok: false, code: 'rate_limited', retry: true };
  if (answer.status >= 500) return { ok: false, code: 'temporary', retry: true };
  if (network === 'linkedin') {
    const id = answer.headers['x-restli-id'] ?? answer.headers['x-linkedin-id'];
    if (answer.status === 201 && id) return { ok: true, externalId: id, url: POST_URL.linkedin(account, id), metrics: { reach: 0, engagement: 0 } };
    return { ok: false, code: 'rejected', retry: false };
  }
  // YouTube: the resumable upload was opened (its address is where the video bytes go next).
  const reasons = (((json.error as Record<string, unknown> | undefined)?.errors as Record<string, unknown>[] | undefined) ?? []).map((item) => String(item.reason));
  if (answer.status === 403 && reasons.some((reason) => /quota|rateLimit/i.test(reason))) return { ok: false, code: 'rate_limited', retry: true };
  const upload = answer.headers.location;
  if (answer.status === 200 && upload) return { ok: true, externalId: `upload:${new URL(upload).searchParams.get('upload_id') ?? 'pending'}`, url: POST_URL.youtube(account, ''), metrics: { reach: 0, engagement: 0 } };
  return { ok: false, code: 'rejected', retry: false };
}
