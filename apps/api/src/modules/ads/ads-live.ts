// M20-08: the live ad platforms — Meta Marketing API (Graph v21.0), Google Ads API (v18, YouTube
// through video campaigns), LinkedIn Marketing API (REST, version 202411) and TikTok Business API
// (v1.3). Each builds its OAuth address and token exchange, the campaign insights read, the daily
// budget change, the customer-list upload (SHA-256 hashes only) and the conversions upload (Meta
// Conversions API, Google Ads enhanced conversions for leads, LinkedIn Conversions API, TikTok Events
// API), and reads the answers, mapping errors to "try again" or "stop". Nothing here calls a network:
// tests use recorded answers. The keys come from the server's environment only (WD-313).
import type { AdPlatform } from './ads-rules.js';
import type { PlatformCampaign } from './ads-mock-data.js';

export type AppKeys = { id: string; secret: string; developerToken?: string };
export type Built = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string | null };
export type Answer = { status: number; headers: Record<string, string>; body: string };
export type LiveFailure = 'token_expired' | 'rate_limited' | 'temporary' | 'rejected';
export type Outcome<T> = ({ ok: true } & T) | { ok: false; code: LiveFailure; retry: boolean };

/** The server's developer credentials per platform (environment only, never in git). */
export const ADS_KEY_ENV: Record<AdPlatform, string[]> = {
  meta: ['META_APP_ID', 'META_APP_SECRET'],
  google: ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN'],
  linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  tiktok: ['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_SECRET'],
};
export function adsKeys(platform: AdPlatform, env: Record<string, string | undefined> = process.env): AppKeys | null {
  const values = ADS_KEY_ENV[platform].map((name) => env[name]?.trim() ?? '');
  if (values.some((value) => !value)) return null;
  return { id: values[0]!, secret: values[1]!, ...(values[2] ? { developerToken: values[2] } : {}) };
}
/** Live platform calls only with ADS_PROVIDER_LIVE=on, never under tests. */
export function liveAdsCallsAllowed(): boolean {
  return process.env.ADS_PROVIDER_LIVE === 'on' && process.env.NODE_ENV !== 'test' && !process.env.VITEST;
}

const GRAPH = 'https://graph.facebook.com/v21.0';
const GOOGLE_ADS = 'https://googleads.googleapis.com/v18';
const LINKEDIN_VERSION = '202411';
const TIKTOK = 'https://business-api.tiktok.com/open_api/v1.3';
export const LIVE_ADS_SCOPES: Record<AdPlatform, string[]> = {
  meta: ['ads_read', 'ads_management', 'business_management'],
  google: ['https://www.googleapis.com/auth/adwords'],
  linkedin: ['r_ads', 'r_ads_reporting', 'rw_ads', 'rw_dmp_segments', 'rw_conversions'],
  tiktok: [],
};
const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const JSON_TYPE = { 'Content-Type': 'application/json' };
const parse = (text: string): Record<string, unknown> => {
  try {
    const json = JSON.parse(text) as unknown;
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
const num = (value: unknown) => (typeof value === 'number' ? value : Number(value ?? 0)) || 0;

/** Where the person is sent to agree (TikTok: the advertiser authorisation page; scopes are set on the app). */
export function adsAuthorizeUrl(platform: AdPlatform, keys: AppKeys, state: string, redirectUri: string): string {
  switch (platform) {
    case 'meta':
      return `https://www.facebook.com/v21.0/dialog/oauth?${form({ client_id: keys.id, redirect_uri: redirectUri, state, scope: LIVE_ADS_SCOPES.meta.join(','), response_type: 'code' })}`;
    case 'google':
      return `https://accounts.google.com/o/oauth2/v2/auth?${form({ client_id: keys.id, redirect_uri: redirectUri, response_type: 'code', scope: LIVE_ADS_SCOPES.google.join(' '), access_type: 'offline', prompt: 'consent', state })}`;
    case 'linkedin':
      return `https://www.linkedin.com/oauth/v2/authorization?${form({ response_type: 'code', client_id: keys.id, redirect_uri: redirectUri, state, scope: LIVE_ADS_SCOPES.linkedin.join(' ') })}`;
    case 'tiktok':
      return `https://business-api.tiktok.com/portal/auth?${form({ app_id: keys.id, state, redirect_uri: redirectUri })}`;
  }
}

/** Code → tokens. */
export function adsTokenRequest(platform: AdPlatform, keys: AppKeys, code: string, redirectUri: string): Built {
  switch (platform) {
    case 'meta':
      return { method: 'GET', url: `${GRAPH}/oauth/access_token?${form({ client_id: keys.id, client_secret: keys.secret, redirect_uri: redirectUri, code })}`, headers: {}, body: null };
    case 'google':
      return { method: 'POST', url: 'https://oauth2.googleapis.com/token', headers: FORM, body: form({ code, client_id: keys.id, client_secret: keys.secret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) };
    case 'linkedin':
      return { method: 'POST', url: 'https://www.linkedin.com/oauth/v2/accessToken', headers: FORM, body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: keys.id, client_secret: keys.secret }) };
    case 'tiktok':
      return { method: 'POST', url: `${TIKTOK}/oauth2/access_token/`, headers: JSON_TYPE, body: JSON.stringify({ app_id: keys.id, secret: keys.secret, auth_code: code }) };
  }
}

/** A token answer → tokens and (TikTok) the advertiser ids the person allowed. Null when refused. */
export function adsTokenAnswer(platform: AdPlatform, answer: Answer, now: Date): { accessToken: string; refreshToken: string | null; expiresAt: Date; advertiserIds: string[] } | null {
  const json = parse(answer.body);
  if (answer.status >= 300) return null;
  if (platform === 'tiktok') {
    const data = (json.data ?? {}) as Record<string, unknown>;
    if (num(json.code) !== 0 || typeof data.access_token !== 'string') return null;
    // TikTok's advertiser tokens do not expire until the person takes the access back.
    return { accessToken: data.access_token, refreshToken: null, expiresAt: new Date(now.getTime() + 365 * 86_400_000), advertiserIds: list(data.advertiser_ids).map(String) };
  }
  if (typeof json.access_token !== 'string' || json.error) return null;
  const seconds = typeof json.expires_in === 'number' ? json.expires_in : platform === 'meta' ? 60 * 86_400 : 3_600;
  return { accessToken: json.access_token, refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : null, expiresAt: new Date(now.getTime() + seconds * 1000), advertiserIds: [] };
}

export type LiveAccount = { externalId: string; customerId?: string; currency: string };
const googleHeaders = (token: string, keys: AppKeys, loginCustomerId?: string) => ({ Authorization: `Bearer ${token}`, 'developer-token': keys.developerToken ?? '', ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}), ...JSON_TYPE });
const linkedinHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0', ...JSON_TYPE });
const googleId = (externalId: string) => externalId.replace(/-/g, '');

/** Campaign results per day from..to (inclusive). Google's video campaigns are YouTube's. */
export function insightsRequest(platform: AdPlatform, token: string, keys: AppKeys, account: LiveAccount, from: string, to: string): Built {
  switch (platform) {
    case 'meta':
      return {
        method: 'GET',
        url: `${GRAPH}/${account.externalId}/insights?${form({ level: 'campaign', time_increment: '1', time_range: JSON.stringify({ since: from, until: to }), fields: 'campaign_id,campaign_name,objective,spend,impressions,clicks,actions', limit: '500' })}`,
        headers: { Authorization: `Bearer ${token}` },
        body: null,
      };
    case 'google':
      return {
        method: 'POST',
        url: `${GOOGLE_ADS}/customers/${googleId(account.externalId)}/googleAds:search`,
        headers: googleHeaders(token, keys),
        body: JSON.stringify({
          query: `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}'`,
        }),
      };
    case 'linkedin': {
      const [fy, fm, fd] = from.split('-').map(Number);
      const [ty, tm, td] = to.split('-').map(Number);
      return {
        method: 'GET',
        url: `https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=(start:(year:${fy},month:${fm},day:${fd}),end:(year:${ty},month:${tm},day:${td}))&accounts=List(${encodeURIComponent(account.externalId)})&fields=costInLocalCurrency,impressions,clicks,externalWebsiteConversions,oneClickLeads,dateRange,pivotValues`,
        headers: linkedinHeaders(token),
        body: null,
      };
    }
    case 'tiktok':
      return {
        method: 'GET',
        url: `${TIKTOK}/report/integrated/get/?${form({ advertiser_id: account.externalId, report_type: 'BASIC', data_level: 'AUCTION_CAMPAIGN', dimensions: JSON.stringify(['campaign_id', 'stat_time_day']), metrics: JSON.stringify(['campaign_name', 'spend', 'impressions', 'clicks', 'conversion']), start_date: from, end_date: to, page_size: '1000' })}`,
        headers: { 'Access-Token': token },
        body: null,
      };
  }
}

const failure = (platform: AdPlatform, answer: Answer): { ok: false; code: LiveFailure; retry: boolean } => {
  const json = parse(answer.body);
  if (platform === 'meta') {
    const code = num((json.error as Record<string, unknown> | undefined)?.code);
    if (code === 190 || code === 102) return { ok: false, code: 'token_expired', retry: false };
    if ([4, 17, 32, 613, 80000, 80004].includes(code)) return { ok: false, code: 'rate_limited', retry: true };
    if (code === 1 || code === 2 || answer.status >= 500) return { ok: false, code: 'temporary', retry: true };
    return { ok: false, code: 'rejected', retry: false };
  }
  if (platform === 'tiktok') {
    const code = num(json.code);
    if (code === 40105 || code === 40104) return { ok: false, code: 'token_expired', retry: false };
    if (code === 40100 || code === 40133 || answer.status === 429) return { ok: false, code: 'rate_limited', retry: true };
    if (code >= 50000 || answer.status >= 500) return { ok: false, code: 'temporary', retry: true };
    return { ok: false, code: 'rejected', retry: false };
  }
  if (answer.status === 401) return { ok: false, code: 'token_expired', retry: false };
  if (answer.status === 429 || /RESOURCE_EXHAUSTED|RATE_EXCEEDED/.test(answer.body)) return { ok: false, code: 'rate_limited', retry: true };
  if (answer.status >= 500) return { ok: false, code: 'temporary', retry: true };
  return { ok: false, code: 'rejected', retry: false };
};
const okStatus = (platform: AdPlatform, answer: Answer) => answer.status < 300 && (platform !== 'tiktok' || num(parse(answer.body).code) === 0);

export type LiveCampaign = Omit<PlatformCampaign, 'dailyBudgetMinor'> & { dailyBudgetMinor: number | null; channel: 'youtube' | null };

/** The insights answer → campaigns with their days (money in minor units of the account's currency). */
export function insightsAnswer(platform: AdPlatform, answer: Answer): Outcome<{ campaigns: LiveCampaign[] }> {
  if (!okStatus(platform, answer)) return failure(platform, answer);
  const json = parse(answer.body);
  const byId = new Map<string, LiveCampaign>();
  const add = (id: string, name: string, objective: string, day: string, spendMinor: number, impressions: number, clicks: number, results: number, extra: Partial<LiveCampaign> = {}) => {
    const campaign = byId.get(id) ?? { externalId: id, name, objective, status: 'active', resultType: 'conversions', error: null, dailyBudgetMinor: null, channel: null, days: [], ...extra };
    campaign.days.push({ day, spendMinor, impressions, clicks, results });
    byId.set(id, campaign);
  };
  if (platform === 'meta') {
    for (const row of list(json.data)) {
      const results = list(row.actions).filter((action) => ['lead', 'purchase', 'offsite_conversion.fb_pixel_lead'].includes(String(action.action_type))).reduce((sum, action) => sum + num(action.value), 0);
      add(String(row.campaign_id), String(row.campaign_name ?? ''), String(row.objective ?? ''), String(row.date_start), Math.round(num(row.spend) * 100), num(row.impressions), num(row.clicks), results);
    }
  } else if (platform === 'google') {
    for (const row of list(json.results)) {
      const campaign = (row.campaign ?? {}) as Record<string, unknown>;
      const metrics = (row.metrics ?? {}) as Record<string, unknown>;
      const video = campaign.advertisingChannelType === 'VIDEO';
      const budget = ((row.campaignBudget ?? {}) as Record<string, unknown>).amountMicros;
      add(String(campaign.id), String(campaign.name ?? ''), video ? 'Video' : String(campaign.advertisingChannelType ?? ''), String(((row.segments ?? {}) as Record<string, unknown>).date), Math.round(num(metrics.costMicros) / 10_000), num(metrics.impressions), num(metrics.clicks), Math.round(num(metrics.conversions)), {
        status: campaign.status === 'PAUSED' ? 'paused' : campaign.status === 'REMOVED' ? 'removed' : 'active',
        dailyBudgetMinor: budget === undefined ? null : Math.round(num(budget) / 10_000),
        channel: video ? 'youtube' : null,
      });
    }
  } else if (platform === 'linkedin') {
    for (const row of list(json.elements)) {
      const start = (((row.dateRange ?? {}) as Record<string, unknown>).start ?? {}) as Record<string, number>;
      const day = `${start.year}-${String(start.month).padStart(2, '0')}-${String(start.day).padStart(2, '0')}`;
      const urn = String(list(row.pivotValues)[0] ?? (row.pivotValues as string[] | undefined)?.[0] ?? '');
      const id = urn.split(':').pop() ?? urn;
      add(id, `Campaign ${id}`, 'Sponsored content', day, Math.round(num(row.costInLocalCurrency) * 100), num(row.impressions), num(row.clicks), num(row.externalWebsiteConversions) + num(row.oneClickLeads), { resultType: 'leads' });
    }
  } else {
    for (const row of list(((json.data ?? {}) as Record<string, unknown>).list)) {
      const dimensions = (row.dimensions ?? {}) as Record<string, unknown>;
      const metrics = (row.metrics ?? {}) as Record<string, unknown>;
      add(String(dimensions.campaign_id), String(metrics.campaign_name ?? ''), 'TikTok', String(dimensions.stat_time_day).slice(0, 10), Math.round(num(metrics.spend) * 100), num(metrics.impressions), num(metrics.clicks), num(metrics.conversion));
    }
  }
  for (const campaign of byId.values()) campaign.days.sort((a, b) => a.day.localeCompare(b.day));
  return { ok: true, campaigns: [...byId.values()] };
}

/** A campaign's daily budget change (minor units of the account's currency). */
export function budgetRequest(platform: AdPlatform, token: string, keys: AppKeys, account: LiveAccount, campaign: { externalId: string; budgetId?: string }, dailyBudgetMinor: number): Built {
  switch (platform) {
    case 'meta':
      return { method: 'POST', url: `${GRAPH}/${campaign.externalId}`, headers: { Authorization: `Bearer ${token}`, ...FORM }, body: form({ daily_budget: String(dailyBudgetMinor) }) };
    case 'google':
      return {
        method: 'POST',
        url: `${GOOGLE_ADS}/customers/${googleId(account.externalId)}/campaignBudgets:mutate`,
        headers: googleHeaders(token, keys),
        body: JSON.stringify({ operations: [{ update: { resourceName: `customers/${googleId(account.externalId)}/campaignBudgets/${campaign.budgetId ?? campaign.externalId}`, amountMicros: String(dailyBudgetMinor * 10_000) }, updateMask: 'amount_micros' }] }),
      };
    case 'linkedin':
      return {
        method: 'POST',
        url: `https://api.linkedin.com/rest/adAccounts/${encodeURIComponent(account.externalId.split(':').pop() ?? '')}/adCampaigns/${campaign.externalId}`,
        headers: { ...linkedinHeaders(token), 'X-RestLi-Method': 'PARTIAL_UPDATE' },
        body: JSON.stringify({ patch: { $set: { dailyBudget: { amount: (dailyBudgetMinor / 100).toFixed(2), currencyCode: account.currency } } } }),
      };
    case 'tiktok':
      return { method: 'POST', url: `${TIKTOK}/campaign/update/`, headers: { 'Access-Token': token, ...JSON_TYPE }, body: JSON.stringify({ advertiser_id: account.externalId, campaign_id: campaign.externalId, budget: dailyBudgetMinor / 100 }) };
  }
}
export function budgetAnswer(platform: AdPlatform, answer: Answer): Outcome<Record<never, never>> {
  return okStatus(platform, answer) ? { ok: true } : failure(platform, answer);
}

/** Adds SHA-256 hashed people to a customer list (never a plain email or phone). */
export function audienceRequest(platform: AdPlatform, token: string, keys: AppKeys, account: LiveAccount, audienceId: string, hashes: { email: string | null; phone: string | null }[]): Built {
  for (const one of hashes) for (const value of [one.email, one.phone]) if (value !== null && !/^[0-9a-f]{64}$/.test(value)) throw new Error('Only SHA-256 hashes go to an ad platform');
  switch (platform) {
    case 'meta':
      return { method: 'POST', url: `${GRAPH}/${audienceId}/users`, headers: { Authorization: `Bearer ${token}`, ...JSON_TYPE }, body: JSON.stringify({ payload: { schema: ['EMAIL_SHA256', 'PHONE_SHA256'], data: hashes.map((one) => [one.email ?? '', one.phone ?? '']) } }) };
    case 'google':
      return {
        method: 'POST',
        url: `${GOOGLE_ADS}/customers/${googleId(account.externalId)}/offlineUserDataJobs/${audienceId}:addOperations`,
        headers: googleHeaders(token, keys),
        body: JSON.stringify({ operations: hashes.map((one) => ({ create: { userIdentifiers: [...(one.email ? [{ hashedEmail: one.email }] : []), ...(one.phone ? [{ hashedPhoneNumber: one.phone }] : [])] } })) }),
      };
    case 'linkedin':
      return { method: 'POST', url: `https://api.linkedin.com/rest/dmpSegments/${audienceId}/users`, headers: { ...linkedinHeaders(token), 'X-RestLi-Method': 'BATCH_CREATE' }, body: JSON.stringify({ elements: hashes.filter((one) => one.email).map((one) => ({ action: 'ADD', userIds: [{ idType: 'SHA256_EMAIL', idValue: one.email }] })) }) };
    case 'tiktok':
      return { method: 'POST', url: `${TIKTOK}/segment/mapping/`, headers: { 'Access-Token': token, ...JSON_TYPE }, body: JSON.stringify({ advertiser_ids: [account.externalId], action: 'add', id_schema: ['EMAIL_SHA256', 'PHONE_SHA256'], id_list: hashes.map((one) => [one.email ?? '', one.phone ?? '']), custom_audience_id: audienceId }) };
  }
}
export function audienceAnswer(platform: AdPlatform, answer: Answer): Outcome<Record<never, never>> {
  return okStatus(platform, answer) ? { ok: true } : failure(platform, answer);
}

export type LiveConversion = { eventId: string; event: string; occurredAt: Date; value: number | null; currency: string | null; emailHash: string | null; phoneHash: string | null; clickId: string | null };

/** Conversions: Meta Conversions API, Google Ads enhanced conversions for leads, LinkedIn Conversions API, TikTok Events API. */
export function conversionsRequest(platform: AdPlatform, token: string, keys: AppKeys, account: LiveAccount & { pixelId?: string; conversionAction?: string }, events: LiveConversion[]): Built {
  const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
  switch (platform) {
    case 'meta':
      return {
        method: 'POST',
        url: `${GRAPH}/${account.pixelId ?? account.externalId}/events`,
        headers: { Authorization: `Bearer ${token}`, ...JSON_TYPE },
        body: JSON.stringify({ data: events.map((one) => ({ event_name: one.event, event_time: seconds(one.occurredAt), event_id: one.eventId, action_source: 'system_generated', user_data: { em: one.emailHash ? [one.emailHash] : [], ph: one.phoneHash ? [one.phoneHash] : [] }, ...(one.value !== null ? { custom_data: { value: one.value, currency: one.currency } } : {}) })) }),
      };
    case 'google':
      return {
        method: 'POST',
        url: `${GOOGLE_ADS}/customers/${googleId(account.externalId)}:uploadClickConversions`,
        headers: googleHeaders(token, keys),
        body: JSON.stringify({
          partialFailure: true,
          conversions: events.map((one) => ({
            conversionAction: account.conversionAction ?? `customers/${googleId(account.externalId)}/conversionActions/${one.event}`,
            conversionDateTime: one.occurredAt.toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00:00'),
            orderId: one.eventId,
            ...(one.clickId ? { gclid: one.clickId } : {}),
            userIdentifiers: [...(one.emailHash ? [{ hashedEmail: one.emailHash }] : []), ...(one.phoneHash ? [{ hashedPhoneNumber: one.phoneHash }] : [])],
            ...(one.value !== null ? { conversionValue: one.value, currencyCode: one.currency } : {}),
          })),
        }),
      };
    case 'linkedin':
      return {
        method: 'POST',
        url: 'https://api.linkedin.com/rest/conversionEvents',
        headers: { ...linkedinHeaders(token), 'X-RestLi-Method': 'BATCH_CREATE' },
        body: JSON.stringify({ elements: events.map((one) => ({ conversion: `urn:lla:llaPartnerConversion:${one.event}`, conversionHappenedAt: one.occurredAt.getTime(), eventId: one.eventId, user: { userIds: [...(one.emailHash ? [{ idType: 'SHA256_EMAIL', idValue: one.emailHash }] : []), ...(one.clickId ? [{ idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: one.clickId }] : [])] }, ...(one.value !== null ? { conversionValue: { currencyCode: one.currency, amount: String(one.value) } } : {}) })) }),
      };
    case 'tiktok':
      return {
        method: 'POST',
        url: `${TIKTOK}/event/track/`,
        headers: { 'Access-Token': token, ...JSON_TYPE },
        body: JSON.stringify({ event_source: 'crm', event_source_id: account.pixelId ?? account.externalId, data: events.map((one) => ({ event: one.event, event_time: seconds(one.occurredAt), event_id: one.eventId, user: { email: one.emailHash ?? undefined, phone: one.phoneHash ?? undefined, ttclid: one.clickId ?? undefined }, ...(one.value !== null ? { properties: { value: one.value, currency: one.currency } } : {}) })) }),
      };
  }
}
export function conversionsAnswer(platform: AdPlatform, answer: Answer): Outcome<{ partialFailure: boolean }> {
  if (!okStatus(platform, answer)) return failure(platform, answer);
  return { ok: true, partialFailure: platform === 'google' && Boolean(parse(answer.body).partialFailureError) };
}
