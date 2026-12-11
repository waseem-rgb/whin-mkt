// M13-01, M13-02: one provider interface per ad platform (OAuth, the ad accounts a login sees,
// campaigns with daily spend and results, customer-list audiences and look-alikes), with a local
// mock for each. No platform is ever called (WD-170): the mock's consent screen is a page of this
// app (/ads-mock/<platform>/authorize), its codes are signed with the shared mock OAuth signer, its
// numbers are steady made-up values worked out from the ids and the day. Live providers are not
// built; connecting live is refused in production.
import { randomBytes } from 'node:crypto';
import { MockCodeSigner } from '../integrations/mock-oauth.js';
import { type AdAccountChoice, adsMockKey, MOCK_BILLING_PREFIX, mockAdAccounts, mockCampaigns, type PlatformCampaign } from './ads-mock-data.js';
import { conversionPayload, type OutgoingConversion } from './ads-conversion-rules.js';
import { AD_PLATFORMS, type AdPlatform, MOCK_LOOKALIKE_MIN, PLATFORM_RULES } from './ads-rules.js';

export type { AdAccountChoice, PlatformCampaign };

export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[] };
export type SyncFailure = 'token_expired' | 'access_revoked' | 'billing_issue' | 'rate_limited' | 'temporary';
export type CampaignsAnswer = { ok: true; campaigns: PlatformCampaign[] } | { ok: false; code: SyncFailure };
export type AudienceFailure = 'token_expired' | 'access_revoked' | 'terms_not_accepted' | 'source_too_small' | 'not_supported' | 'temporary' | 'region_not_allowed';
export type AudienceAnswer = { ok: true; audienceId: string; size: number } | { ok: false; code: AudienceFailure };
export type MembersAnswer = { ok: true; size: number } | { ok: false; code: AudienceFailure };
/** What the mock platform was asked (counts and hashes only), so tests and the hand test can see removals. */
export type MockCall = { at: Date; platform: AdPlatform; call: 'create' | 'add' | 'remove' | 'delete' | 'lookalike'; audienceId: string; hashes: string[] };
/** M13-03: one upload's answer: per event, received (or already received) or refused with a code. */
export type ConversionsAnswer = { ok: true; results: { eventId: string; ok: boolean; duplicate?: boolean; code?: string }[] } | { ok: false; code: SyncFailure };
export type BudgetAnswer = { ok: true; dailyBudgetMinor: number } | { ok: false; code: SyncFailure | 'campaign_not_found' };
/** M13-03: an upload the mock got (the request body as the platform would get it: hashes only). */
export type MockUpload = { at: Date; platform: AdPlatform; account: string; body: Record<string, unknown> };

export interface AdsProvider {
  readonly platform: AdPlatform;
  authorizeUrl(input: { state: string; redirectUri: string }): string;
  /** The consent screen's "Allow": a code for this login (the brand name and company currency make its sample accounts). */
  issueCode(state: string, login: { hint: string; currency: string }, now: Date): string;
  /** Code → tokens and the login; null when the code is wrong, for another state, or old. */
  exchangeCode(code: string, state: string, now: Date): { tokens: TokenSet; login: { hint: string; currency: string } } | null;
  /** The ad accounts this login can manage (the account picker). */
  adAccounts(accessToken: string, login: { hint: string; currency: string }): AdAccountChoice[];
  refresh(refreshToken: string, now: Date): TokenSet | null;
  /** Campaigns of an ad account with their days from..to (inclusive, the account's days). */
  campaigns(accessToken: string, account: { externalId: string; currency: string; name?: string }, from: string, to: string): CampaignsAnswer;
  createAudience(accessToken: string, account: { externalId: string }, name: string, now: Date): AudienceAnswer;
  addMembers(accessToken: string, audienceId: string, hashes: string[], now: Date): MembersAnswer;
  removeMembers(accessToken: string, audienceId: string, hashes: string[], now: Date): MembersAnswer;
  deleteAudience(accessToken: string, audienceId: string, now: Date): MembersAnswer;
  createLookalike(accessToken: string, account: { externalId: string }, input: { sourceAudienceId: string; sourceSize: number; country: string; percent: number; name: string }, now: Date): AudienceAnswer;
  /** M13-03: offline conversions (Google Data Manager API, Meta / LinkedIn Conversions API). */
  uploadConversions(accessToken: string, account: { externalId: string }, events: OutgoingConversion[], now: Date): ConversionsAnswer;
  /** M13-04: sets an ad campaign's daily budget (minor units of the account's currency). */
  setDailyBudget(accessToken: string, account: { externalId: string }, campaignExternalId: string, dailyBudgetMinor: number): BudgetAnswer;
}

const TOKEN_PREFIX: Record<AdPlatform, string> = { google: 'ya29.', meta: 'EAAB', linkedin: 'AQX', tiktok: 'act.' };
/** A refresh token with this word is refused (an access the person took back). */
export const MOCK_REVOKED = 'revoked';
/** A click id with this word is refused by the mock as not one of the platform's (hand test, tests). */
export const MOCK_BAD_CLICK = 'bad';
/** An audience name with this word makes the mock refuse it as if the platform's terms were not accepted. */
export const MOCK_TERMS_WORD = '#noterms';

class MockAdsProvider implements AdsProvider {
  private readonly codes: MockCodeSigner;
  /** The last calls this mock got (kept in memory, at most 500), for tests and the hand test. */
  readonly calls: MockCall[] = [];
  /** M13-03: the last uploads (at most 100) and the event ids the platform already has (dedupe). */
  readonly uploads: MockUpload[] = [];
  private readonly received = new Set<string>();
  /** M13-04: daily budgets changed on the "platform" (campaign external id → minor units). */
  private readonly budgets = new Map<string, number>();
  /** Tests only: the next uploads fail with this code (one per entry). */
  readonly failNextUploads: SyncFailure[] = [];

  constructor(
    readonly platform: AdPlatform,
    private readonly key: Buffer,
    private readonly webOrigin: string,
  ) {
    this.codes = new MockCodeSigner(key, `ads:${platform}`);
  }

  private note(call: Omit<MockCall, 'platform'>) {
    this.calls.push({ ...call, platform: this.platform });
    if (this.calls.length > 500) this.calls.splice(0, this.calls.length - 500);
  }

  authorizeUrl(input: { state: string; redirectUri: string }): string {
    const params = new URLSearchParams({ client_id: 'whin-mkt-mock', response_type: 'code', redirect_uri: input.redirectUri, state: input.state, scope: PLATFORM_RULES[this.platform].scopes.join(' ') });
    return `${this.webOrigin}/ads-mock/${this.platform}/authorize?${params.toString()}`;
  }

  issueCode(state: string, login: { hint: string; currency: string }, now: Date): string {
    return this.codes.issue(state, { h: login.hint.slice(0, 80), c: login.currency }, now);
  }

  private tokens(now: Date): TokenSet {
    const rules = PLATFORM_RULES[this.platform];
    return {
      accessToken: `${TOKEN_PREFIX[this.platform]}mock${randomBytes(24).toString('base64url')}`,
      refreshToken: rules.token.refresh ? `mockrefresh${randomBytes(24).toString('base64url')}` : null,
      expiresAt: new Date(now.getTime() + (rules.token.refresh ? rules.token.minutes * 60_000 : rules.token.days * 86_400_000)),
      scopes: [...rules.scopes],
    };
  }

  exchangeCode(code: string, state: string, now: Date) {
    const data = this.codes.read<{ h?: unknown; c?: unknown }>(code, state, now);
    if (!data || typeof data.h !== 'string' || typeof data.c !== 'string' || !/^[A-Z]{3}$/.test(data.c)) return null;
    return { tokens: this.tokens(now), login: { hint: data.h, currency: data.c } };
  }

  private valid(token: string): boolean {
    return token.startsWith(TOKEN_PREFIX[this.platform]);
  }

  adAccounts(accessToken: string, login: { hint: string; currency: string }): AdAccountChoice[] {
    if (!this.valid(accessToken)) return [];
    return mockAdAccounts(this.key, this.platform, login.hint, login.currency);
  }

  refresh(refreshToken: string, now: Date): TokenSet | null {
    if (!PLATFORM_RULES[this.platform].token.refresh || refreshToken.includes(MOCK_REVOKED)) return null;
    return this.tokens(now);
  }

  campaigns(accessToken: string, account: { externalId: string; currency: string; name?: string }, from: string, to: string): CampaignsAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    if (account.externalId.startsWith(MOCK_BILLING_PREFIX)) return { ok: false, code: 'billing_issue' };
    const campaigns = mockCampaigns(this.key, this.platform, account, from, to).map((campaign) => ({ ...campaign, dailyBudgetMinor: this.budgets.get(campaign.externalId) ?? campaign.dailyBudgetMinor }));
    return { ok: true, campaigns };
  }

  createAudience(accessToken: string, _account: { externalId: string }, name: string, now: Date): AudienceAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    if (name.toLowerCase().includes(MOCK_TERMS_WORD)) return { ok: false, code: 'terms_not_accepted' };
    const audienceId = `${this.platform}-aud-${now.getTime().toString(36)}${randomBytes(4).toString('hex')}`;
    this.note({ at: now, call: 'create', audienceId, hashes: [] });
    return { ok: true, audienceId, size: 0 };
  }

  addMembers(accessToken: string, audienceId: string, hashes: string[], now: Date): MembersAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    if (hashes.some((hash) => !/^[0-9a-f]{64}$/.test(hash))) return { ok: false, code: 'temporary' };
    this.note({ at: now, call: 'add', audienceId, hashes });
    return { ok: true, size: hashes.length };
  }

  removeMembers(accessToken: string, audienceId: string, hashes: string[], now: Date): MembersAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    this.note({ at: now, call: 'remove', audienceId, hashes });
    return { ok: true, size: hashes.length };
  }

  deleteAudience(accessToken: string, audienceId: string, now: Date): MembersAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    this.note({ at: now, call: 'delete', audienceId, hashes: [] });
    return { ok: true, size: 0 };
  }

  uploadConversions(accessToken: string, account: { externalId: string }, events: OutgoingConversion[], now: Date): ConversionsAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    if (account.externalId.startsWith(MOCK_BILLING_PREFIX)) return { ok: false, code: 'billing_issue' };
    const forced = this.failNextUploads.shift();
    if (forced) return { ok: false, code: forced };
    this.uploads.push({ at: now, platform: this.platform, account: account.externalId, body: conversionPayload(this.platform, account, events) });
    if (this.uploads.length > 100) this.uploads.splice(0, this.uploads.length - 100);
    const results = events.map((event) => {
      const key = `${account.externalId}:${event.eventId}`;
      if (this.received.has(key)) return { eventId: event.eventId, ok: true, duplicate: true };
      const { emailHash, phoneHash, phone2Hash, clickId } = event.identity;
      if (!emailHash && !phoneHash && !clickId) return { eventId: event.eventId, ok: false, code: 'no_identifier' };
      if ([emailHash, phoneHash, phone2Hash].some((hash) => hash !== null && !/^[0-9a-f]{64}$/.test(hash))) return { eventId: event.eventId, ok: false, code: 'invalid_hash' };
      if (clickId?.toLowerCase().includes(MOCK_BAD_CLICK)) return { eventId: event.eventId, ok: false, code: 'invalid_click_id' };
      this.received.add(key);
      return { eventId: event.eventId, ok: true };
    });
    return { ok: true, results };
  }

  setDailyBudget(accessToken: string, _account: { externalId: string }, campaignExternalId: string, dailyBudgetMinor: number): BudgetAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    if (!Number.isInteger(dailyBudgetMinor) || dailyBudgetMinor < 0) return { ok: false, code: 'temporary' };
    this.budgets.set(campaignExternalId, dailyBudgetMinor);
    return { ok: true, dailyBudgetMinor };
  }

  /** The mock keeps budgets in memory: after a restart the API tells it the ones WHIN-MKT set. */
  rememberBudget(campaignExternalId: string, dailyBudgetMinor: number): void {
    if (!this.budgets.has(campaignExternalId)) this.budgets.set(campaignExternalId, dailyBudgetMinor);
  }

  createLookalike(accessToken: string, _account: { externalId: string }, input: { sourceAudienceId: string; sourceSize: number; country: string; percent: number; name: string }, now: Date): AudienceAnswer {
    if (!this.valid(accessToken)) return { ok: false, code: 'token_expired' };
    const rule = PLATFORM_RULES[this.platform].lookalike;
    if (!rule || !rule.percents.includes(input.percent)) return { ok: false, code: 'not_supported' };
    if (input.sourceSize < MOCK_LOOKALIKE_MIN) return { ok: false, code: 'source_too_small' };
    const audienceId = `${this.platform}-lal-${now.getTime().toString(36)}${randomBytes(4).toString('hex')}`;
    this.note({ at: now, call: 'lookalike', audienceId, hashes: [] });
    // A made-up reach: a share of a country's online people (India and the UAE differ a lot).
    const people = input.country === 'IN' ? 450_000_000 : input.country === 'AE' ? 9_000_000 : 20_000_000;
    return { ok: true, audienceId, size: Math.round((people * input.percent) / 100) };
  }
}

/** The mock provider of every platform. `integrationsKey` signs the mock's codes (never a platform secret). */
export function mockAdsProviders(integrationsKey: string, webOrigin: string): Record<AdPlatform, MockAdsProvider> {
  const key = adsMockKey(integrationsKey);
  return Object.fromEntries(AD_PLATFORMS.map((platform) => [platform, new MockAdsProvider(platform, key, webOrigin)])) as unknown as Record<AdPlatform, MockAdsProvider>;
}

export type { MockAdsProvider };
