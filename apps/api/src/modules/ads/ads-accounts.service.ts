// M13-01: connected ad accounts. A brand connects Google Ads, Meta and LinkedIn ad accounts through
// the platform's OAuth (here: the mock provider and its consent page on this app — no platform is
// ever called, WD-170), then picks which of the login's ad accounts to add (the account picker).
// Tokens are sealed at rest with the integrations SecretBox (bound to the company and the account)
// and never shown, logged or audited. The ads job keeps short tokens fresh, tells the Inbox 7 days
// before a long one ends and marks an ended one "Needs reconnect" (as M12, WD-148). Connecting,
// reconnecting, disconnecting and "Sync now" need integrations:manage; reading needs
// campaigns:view, and money (spend) needs budget:view. Agency: their brands only.
// M20-08: TikTok Ads joins as a practice platform; a live connection builds the platform's real consent
// address only with the server's developer credentials, the company's Live sending switch and not on a
// pilot site; finishing it needs ADS_PROVIDER_LIVE=on (WD-313).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AGENTS } from '../ai/agents.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { LiveSendingService } from '../channels/live-sending.service.js';
import { ADS_KEY_ENV, adsAuthorizeUrl, adsKeys, liveAdsCallsAllowed } from './ads-live.js';
import type { Requester } from '../inbox/inbox-types.js';
import { hashOAuthState, newOAuthState, OAUTH_STATE_MINUTES, plausibleOAuthState } from '../integrations/mock-oauth.js';
import { SecretBox } from '../integrations/secret-box.js';
import { type AdAccountChoice, mockAdsProviders, type MockAdsProvider, type TokenSet } from './ads-providers.js';
import { AD_PLATFORMS, type AdPlatform, EXPIRY_WARNING_DAYS, GRANT_MINUTES, isAdPlatform, PLATFORM_RULES } from './ads-rules.js';
import { campaignSpendLines, coveringHandEntries, type HandEntry } from './ads-spend-lines.js';
import { mocksAllowed } from '../../mocks.js';

export const ADS_ACCOUNT_ALERT = 'ads.account';
const REFRESH_BEFORE_MS = 10 * 60_000;
const NOBODY = '00000000-0000-0000-0000-000000000000';

export type AdAccountRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  platform: AdPlatform;
  mode: 'mock' | 'live';
  external_id: string;
  name: string;
  currency: string;
  status: 'connected' | 'needs_reconnect' | 'disconnected';
  status_reason: string | null;
  access_token_sealed: string | null;
  refresh_token_sealed: string | null;
  token_expires_at: Date | null;
  scopes: string[];
  sync_status: 'never' | 'ok' | 'failed';
  sync_error: string | null;
  sync_warnings: string[];
  last_sync_at: Date | null;
  last_sync_day: string | null;
  /** WD-185: the last day read by a good sync (a failed sync leaves it). */
  last_good_day: string | null;
  error_request_id: string | null;
  expiry_request_id: string | null;
  connected_by: string | null;
  connected_by_name: string;
  connected_at: Date;
  sample: boolean;
};

export const AD_ACCOUNT_SELECT = `SELECT a.*, a.last_sync_day::text AS last_sync_day, a.last_good_day::text AS last_good_day, a.currency::text AS currency, b.name AS brand_name FROM ads.accounts a JOIN tenant.brands b ON b.id = a.brand_id`;

/** The account's state as the screens show it: Connected, Access ends soon, Needs reconnect, Disconnected. */
export function adAccountState(row: Pick<AdAccountRow, 'status' | 'token_expires_at' | 'refresh_token_sealed'>, now = new Date()): 'connected' | 'expiring' | 'needs_reconnect' | 'disconnected' {
  if (row.status !== 'connected') return row.status;
  if (!row.refresh_token_sealed && row.token_expires_at && row.token_expires_at.getTime() - now.getTime() <= EXPIRY_WARNING_DAYS * 86_400_000) return 'expiring';
  return 'connected';
}

type GrantRow = { id: string; brand_id: string; brand_name: string; platform: AdPlatform; access_token_sealed: string; refresh_token_sealed: string | null; token_expires_at: Date; scopes: string[]; choices: AdAccountChoice[]; user_id: string; expires_at: Date };

@Injectable()
export class AdsAccountsService implements OnModuleInit {
  private readonly box: SecretBox;
  readonly providers: Record<AdPlatform, MockAdsProvider>;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LiveSendingService) private readonly liveSending: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
    this.providers = mockAdsProviders(config.integrationsKey, config.webOrigin);
  }

  onModuleInit(): void {
    this.inbox.registerType(ADS_ACCOUNT_ALERT, {
      permission: 'integrations:manage',
      notice: true,
      describe: {
        name: { en: 'Ad account', ar: 'حساب إعلانات', hi: 'विज्ञापन खाता' },
        fields: {
          account: { en: 'Ad account', ar: 'حساب الإعلانات', hi: 'विज्ञापन खाता' },
          platform: { en: 'Platform', ar: 'المنصة', hi: 'प्लैटफ़ॉर्म' },
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          problem: { en: 'Problem', ar: 'المشكلة', hi: 'समस्या' },
          expires: { en: 'Access ends', ar: 'تنتهي الصلاحية', hi: 'पहुँच ख़त्म होगी' },
        },
        reasons: {
          ads_token_expiring: {
            en: 'Access to the ad account {account} ({platform}) ends on {date}. Reconnect it in Ads › Accounts before then, or its spend and audiences stop updating.',
            ar: 'تنتهي صلاحية الوصول إلى حساب الإعلانات {account} ({platform}) في {date}. أعد ربطه من الإعلانات › الحسابات قبل ذلك، وإلا يتوقف تحديث إنفاقه وجماهيره.',
            hi: 'विज्ञापन खाते {account} ({platform}) की पहुँच {date} को ख़त्म होगी। उससे पहले विज्ञापन › खाते में इसे दोबारा जोड़ें, वरना इसका ख़र्च और ऑडियंस अपडेट होना बंद हो जाएँगे।',
          },
          ads_token_expired: {
            en: 'Access to the ad account {account} ({platform}) has ended. Reconnect it in Ads › Accounts; its daily sync, audience refreshes and removals wait until then.',
            ar: 'انتهت صلاحية الوصول إلى حساب الإعلانات {account} ({platform}). أعد ربطه من الإعلانات › الحسابات؛ وتنتظر المزامنة اليومية وتحديثات الجماهير وعمليات الإزالة حتى ذلك الحين.',
            hi: 'विज्ञापन खाते {account} ({platform}) की पहुँच ख़त्म हो गई है। विज्ञापन › खाते में इसे दोबारा जोड़ें; तब तक इसका रोज़ का सिंक, ऑडियंस रीफ़्रेश और हटाना रुके रहेंगे।',
          },
          ads_sync_failed: {
            en: 'The daily sync of the ad account {account} ({platform}) failed: {problem}. Open Ads › Accounts to see it; the sync tries again every day.',
            ar: 'فشلت المزامنة اليومية لحساب الإعلانات {account} ({platform}): {problem}. افتح الإعلانات › الحسابات للاطلاع عليها؛ تُعاد المحاولة كل يوم.',
            hi: 'विज्ञापन खाते {account} ({platform}) का रोज़ का सिंक विफल रहा: {problem}। देखने के लिए विज्ञापन › खाते खोलें; सिंक हर दिन फिर से कोशिश करता है।',
          },
        },
      },
    });
  }

  // ------------------------------------------------------------ tokens

  private sealContext(tenantId: string, id: string, what: 'access' | 'refresh'): string {
    return `${tenantId}/ad-account/${id}/${what}`;
  }

  private grantContext(tenantId: string, id: string, what: 'access' | 'refresh'): string {
    return `${tenantId}/ad-grant/${id}/${what}`;
  }

  sealed(tenantId: string, id: string, tokens: Pick<TokenSet, 'accessToken' | 'refreshToken'>): [string, string | null] {
    return [this.box.seal(tokens.accessToken, this.sealContext(tenantId, id, 'access')), tokens.refreshToken ? this.box.seal(tokens.refreshToken, this.sealContext(tenantId, id, 'refresh')) : null];
  }

  /** The plain access token, for the sync and audiences only (never returned by the API). */
  accessToken(row: Pick<AdAccountRow, 'tenant_id' | 'id' | 'access_token_sealed'>): string | null {
    return row.access_token_sealed ? this.box.open(row.access_token_sealed, this.sealContext(row.tenant_id, row.id, 'access')) : null;
  }

  private mockOnly(): void {
    // Live connections are not built: no app keys, no platform is called (WD-170).
    if (!mocksAllowed(this.config)) throw new ApiError(409, 'ads_live_not_built');
  }

  // ------------------------------------------------------------ reading

  view(row: AdAccountRow, company: CompanyContext, extra: { campaigns: number; spend30: string | null } = { campaigns: 0, spend30: null }, now = new Date()) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      platform: row.platform,
      mode: row.mode,
      externalId: row.external_id,
      name: row.name,
      currency: row.currency.trim(),
      status: row.status,
      state: adAccountState(row, now),
      statusReason: row.status_reason,
      tokenExpiresAt: row.token_expires_at?.toISOString() ?? null,
      refreshes: row.refresh_token_sealed !== null,
      scopes: row.scopes,
      sync: { status: row.sync_status, error: row.sync_error, warnings: row.sync_warnings, lastSyncAt: row.last_sync_at?.toISOString() ?? null, lastSyncDay: row.last_sync_day },
      campaigns: extra.campaigns,
      // Money only for people who may see budgets and spend (budget:view).
      spend30: can(company, 'budget:view') ? extra.spend30 : null,
      connectedBy: row.connected_by_name,
      connectedAt: row.connected_at.toISOString(),
      sample: row.sample,
    };
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<AdAccountRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1${lock ? ' FOR UPDATE OF a' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  private async extras(client: pg.PoolClient, ids: string[], now: Date): Promise<Map<string, { campaigns: number; spend30: string | null }>> {
    const out = new Map<string, { campaigns: number; spend30: string | null }>();
    if (!ids.length) return out;
    const { rows } = await client.query<{ account_id: string; campaigns: number; spend30: string | null }>(
      `SELECT c.account_id, count(DISTINCT c.id)::int AS campaigns,
              (SELECT sum(d.spend)::text FROM ads.campaign_days d JOIN ads.campaigns c2 ON c2.id = d.ad_campaign_id WHERE c2.account_id = c.account_id AND d.day > ($2::date - 30)) AS spend30
         FROM ads.campaigns c WHERE c.account_id = ANY($1::uuid[]) GROUP BY c.account_id`,
      [ids, now.toISOString().slice(0, 10)],
    );
    for (const row of rows) out.set(row.account_id, { campaigns: row.campaigns, spend30: row.spend30 === null ? null : trimAmount(row.spend30) });
    return out;
  }

  /** GET /v1/ads/accounts: the brands' ad accounts (not disconnected). */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.status <> 'disconnected' ORDER BY b.name, a.platform, a.name`);
      const visible = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const extras = await this.extras(client, visible.map((row) => row.id), now);
      const { rows: brands } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      return {
        items: visible.map((row) => this.view(row, company, extras.get(row.id), now)),
        brands: brands.filter((brand) => mayUseBrand(company, brand.id)),
        platforms: AD_PLATFORMS.map((platform) => ({ platform, scopes: PLATFORM_RULES[platform].scopes, refreshes: PLATFORM_RULES[platform].token.refresh, lookalike: PLATFORM_RULES[platform].lookalike?.kind ?? null })),
        live: await this.liveView(company.tenantId),
        warningDays: EXPIRY_WARNING_DAYS,
        canConnect: can(company, 'integrations:manage'),
        canSeeSpend: can(company, 'budget:view'),
      };
    });
  }

  /** GET /v1/ads/accounts/:id: the account with its latest syncs. */
  async get(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const extras = await this.extras(client, [row.id], now);
      const { rows: runs } = await client.query<{ id: string; trigger: string; started_at: Date; status: string; error: string | null; from_day: string | null; to_day: string | null; campaigns: number; days: number; spend_posted: number; not_posted: number; warnings: string[] }>(
        `SELECT id, trigger, started_at, status, error, from_day::text, to_day::text, campaigns, days, spend_posted, not_posted, warnings FROM ads.sync_runs WHERE account_id = $1 ORDER BY started_at DESC LIMIT 10`,
        [row.id],
      );
      // CW5: the hand-made entries that left days of this account out of budgets (WD-183).
      const { rows: leftOut } = await client.query<{ id: string; name: string; campaign_id: string | null; months: string[] }>(
        `SELECT c.id, c.name, c.campaign_id, array_agg(DISTINCT to_char(e.ads_day, 'YYYY-MM')) AS months
           FROM ads.campaigns c JOIN spend.entries e ON e.ads_campaign_id = c.id AND e.removed WHERE c.account_id = $1 GROUP BY c.id`,
        [row.id],
      );
      const causes = new Map<string, HandEntry & { months: Set<string> }>();
      for (const campaign of leftOut) {
        const lines = campaign.campaign_id ? await campaignSpendLines(client, campaign.campaign_id) : null;
        for (const entry of await coveringHandEntries(client, PLATFORM_RULES[row.platform], { externalId: row.external_id, name: row.name }, campaign.campaign_id, lines)) {
          if (!campaign.months.includes(entry.month)) continue;
          const known = causes.get(entry.id) ?? { ...entry, months: new Set<string>() };
          known.months.add(entry.month);
          causes.set(entry.id, known);
        }
      }
      const money = can(company, 'budget:view');
      return {
        ...this.view(row, company, extras.get(row.id), now),
        canConnect: can(company, 'integrations:manage'),
        leftOutBy: [...causes.values()].map((entry) => ({ id: entry.id, date: entry.entryDate, vendor: entry.vendor, amount: money ? trimAmount(entry.amount) : null, currency: entry.currency, why: entry.why, months: [...entry.months].sort() })),
        runs: runs.map((run) => ({ id: run.id, trigger: run.trigger, at: run.started_at.toISOString(), status: run.status, error: run.error, from: run.from_day, to: run.to_day, campaigns: run.campaigns, days: run.days, spendPosted: run.spend_posted, notPosted: run.not_posted, warnings: run.warnings })),
      };
    });
  }

  // ------------------------------------------------------------ OAuth and the account picker

  /**
   * POST /v1/ads/accounts/connect { brandId, platform, live? } or { accountId } (reconnect) → the
   * platform's consent page. M20-08: a live connection needs the server's developer credentials for
   * the platform and the company's Live sending switch, and never on a pilot site; otherwise it is
   * refused with the reason (audited).
   */
  async start(company: CompanyContext, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['brandId', 'platform', 'accountId', 'live']);
    if (input.live !== undefined && typeof input.live !== 'boolean') throw ApiError.invalidFields([{ field: 'live', code: 'invalid_choice' }]);
    const outcome = await this.database.inTenant(company.tenantId, async (client) => {
      let brandId: string;
      let platform: AdPlatform;
      let reconnect: string | null = null;
      let live = input.live === true;
      if (input.accountId !== undefined) {
        const account = await this.row(client, company, String(input.accountId));
        if (account.status === 'disconnected') throw new ApiError(409, 'ads_account_disconnected');
        ({ brand_id: brandId, platform } = account);
        reconnect = account.id;
        live = account.mode === 'live';
      } else {
        if (!isAdPlatform(input.platform)) throw ApiError.invalidFields([{ field: 'platform', code: 'invalid_choice' }]);
        platform = input.platform;
        const brand = isUuid(input.brandId) ? (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0] : undefined;
        if (!brand || !mayUseBrand(company, brand.id)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
        brandId = brand.id;
      }
      const brandName = (await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [brandId])).rows[0]!.name;
      if (live) {
        const refused = await this.liveRefusal(company.tenantId, platform);
        if (refused) return { refused, platform, brandName };
      } else this.mockOnly();
      const state = newOAuthState();
      await client.query(`DELETE FROM ads.oauth_states WHERE expires_at < now() - interval '1 day'`);
      await client.query(`DELETE FROM ads.grants WHERE expires_at < now()`);
      await client.query(`INSERT INTO ads.oauth_states (state_hash, brand_id, platform, reconnect_account_id, user_id, expires_at, mode) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
        hashOAuthState(state),
        brandId,
        platform,
        reconnect,
        company.userId,
        new Date(now.getTime() + OAUTH_STATE_MINUTES * 60_000),
        live ? 'live' : 'mock',
      ]);
      const redirectUri = `${this.config.webOrigin}/ads/connect/callback`;
      if (live) await this.audit.record(client, { action: 'test', record: { type: 'ad_account', id: reconnect, label: `${brandName} (${platform})` }, after: { brand: brandName, platform, mode: 'live', step: 'consent_started' } });
      return { refused: null, authorizeUrl: live ? adsAuthorizeUrl(platform, adsKeys(platform)!, state, redirectUri) : this.providers[platform].authorizeUrl({ state, redirectUri }), platform, reconnect: reconnect !== null };
    });
    if (outcome.refused) {
      const refused = outcome.refused;
      await this.database.inTenant(company.tenantId, (client) =>
        this.audit.record(client, { action: 'refuse', record: { type: 'ad_account', label: `${outcome.brandName} (${outcome.platform})` }, after: { brand: outcome.brandName, platform: outcome.platform, mode: 'live', reason: refused.code } }),
      );
      throw new ApiError(409, refused.code, [], {}, refused.details);
    }
    return { authorizeUrl: outcome.authorizeUrl, platform: outcome.platform, reconnect: outcome.reconnect };
  }

  /** M20-08: why a live connection cannot start now, or null when it may (WD-313). */
  private async liveRefusal(tenantId: string, platform: AdPlatform): Promise<{ code: 'ads_live_pilot' | 'ads_live_keys_missing' | 'live_sending_off'; details?: Record<string, unknown> } | null> {
    if (this.config.pilotMode) return { code: 'ads_live_pilot' };
    if (!adsKeys(platform)) return { code: 'ads_live_keys_missing', details: { keys: ADS_KEY_ENV[platform] } };
    if (!(await this.liveSending.allowed(tenantId))) return { code: 'live_sending_off' };
    return null;
  }

  /** M20-08: what the connect window shows about live connections. */
  async liveView(tenantId: string) {
    return { pilot: this.config.pilotMode, liveSending: await this.liveSending.allowed(tenantId), platforms: AD_PLATFORMS.map((platform) => ({ platform, keysPresent: adsKeys(platform) !== null })) };
  }

  private async stateRow(client: pg.PoolClient, company: CompanyContext, state: unknown, now: Date, lock: boolean) {
    if (!plausibleOAuthState(state)) throw new ApiError(400, 'ads_oauth_state_invalid');
    const { rows } = await client.query<{ id: string; brand_id: string; platform: AdPlatform; mode: 'mock' | 'live'; reconnect_account_id: string | null; user_id: string; expires_at: Date; used_at: Date | null; brand_name: string }>(
      `SELECT s.*, b.name AS brand_name FROM ads.oauth_states s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.state_hash = $1${lock ? ' FOR UPDATE OF s' : ''}`,
      [hashOAuthState(state)],
    );
    const row = rows[0];
    if (!row || row.user_id !== company.userId || row.used_at || row.expires_at.getTime() < now.getTime()) throw new ApiError(400, 'ads_oauth_state_invalid');
    return row;
  }

  private async companyCurrency(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies')).rows[0]!.currency.trim();
  }

  /** GET /v1/ads/mock/:platform/consent?state=: what the mock platform's consent page shows. */
  async mockConsent(company: CompanyContext, platform: string, state: unknown, now = new Date()) {
    this.mockOnly();
    if (!isAdPlatform(platform)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, state, now, false);
      if (row.platform !== platform) throw new ApiError(400, 'ads_oauth_state_invalid');
      return { platform, appName: 'WHIN-MKT', scopes: PLATFORM_RULES[platform].scopes, login: `marketing@${slug(row.brand_name)}.example`, reconnect: row.reconnect_account_id !== null };
    });
  }

  /** POST /v1/ads/mock/:platform/authorize { state, allow }: the mock platform's answer (a redirect back here). */
  async mockAuthorize(company: CompanyContext, platform: string, body: unknown, now = new Date()) {
    this.mockOnly();
    if (!isAdPlatform(platform)) throw ApiError.notFound();
    const input = objectWithOnly(body, ['state', 'allow']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, input.state, now, false);
      if (row.platform !== platform) throw new ApiError(400, 'ads_oauth_state_invalid');
      const params = new URLSearchParams({ state: String(input.state), platform });
      if (input.allow !== true) params.set('error', 'access_denied');
      else params.set('code', this.providers[platform].issueCode(String(input.state), { hint: row.brand_name, currency: await this.companyCurrency(client) }, now));
      return { redirectUrl: `${this.config.webOrigin}/ads/connect/callback?${params.toString()}` };
    });
  }

  /**
   * POST /v1/ads/accounts/callback { state, code?, error? }: the platform's answer. A new connection
   * gives the account picker (the login's ad accounts); a reconnect renews the account at once.
   * The state is used up in its own transaction first (as M12, WD-164).
   */
  async callback(company: CompanyContext, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['state', 'code', 'error', 'platform']);
    const state = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, input.state, now, true);
      await client.query('UPDATE ads.oauth_states SET used_at = now() WHERE id = $1', [row.id]);
      return row;
    });
    if (state.mode !== 'live') this.mockOnly();
    if (input.error !== undefined || typeof input.code !== 'string') throw new ApiError(400, 'ads_oauth_denied');
    if (state.mode === 'live') {
      // M20-08: checked again (the gate may have closed); the platform is called only with live calls on.
      const refused = await this.liveRefusal(company.tenantId, state.platform);
      if (refused) throw new ApiError(409, refused.code, [], {}, refused.details);
      if (!liveAdsCallsAllowed()) throw new ApiError(409, 'ads_live_calls_off');
      // The live code exchange and account sync are built as tested requests (ads-live.ts) but not
      // wired to the sync, audiences, conversions and pacing jobs yet (WD-313).
      throw new ApiError(409, 'ads_live_not_built');
    }
    const answer = this.providers[state.platform].exchangeCode(input.code, String(input.state), now);
    if (!answer) throw new ApiError(400, 'ads_oauth_code_invalid');
    const choices = this.providers[state.platform].adAccounts(answer.tokens.accessToken, answer.login);
    if (state.reconnect_account_id) {
      const id = await this.database.inTenant(company.tenantId, (client) => this.reconnected(client, company, state.reconnect_account_id!, answer.tokens, choices, now));
      return { reconnected: await this.get(company, id, now) };
    }
    const grantId = await this.database.inTenant(company.tenantId, async (client) => {
      const id = randomUUID();
      const tenantId = company.tenantId;
      await client.query(
        `INSERT INTO ads.grants (id, brand_id, platform, access_token_sealed, refresh_token_sealed, token_expires_at, scopes, choices, user_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          state.brand_id,
          state.platform,
          this.box.seal(answer.tokens.accessToken, this.grantContext(tenantId, id, 'access')),
          answer.tokens.refreshToken ? this.box.seal(answer.tokens.refreshToken, this.grantContext(tenantId, id, 'refresh')) : null,
          answer.tokens.expiresAt,
          answer.tokens.scopes,
          JSON.stringify(choices),
          company.userId,
          new Date(now.getTime() + GRANT_MINUTES * 60_000),
        ],
      );
      return id;
    });
    return { picker: await this.grant(company, grantId, now) };
  }

  private async grantRow(client: pg.PoolClient, company: CompanyContext, id: string, now: Date, lock = false): Promise<GrantRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<GrantRow>(`SELECT g.*, b.name AS brand_name FROM ads.grants g JOIN tenant.brands b ON b.id = g.brand_id WHERE g.id = $1${lock ? ' FOR UPDATE OF g' : ''}`, [id]);
    const row = rows[0];
    if (!row || row.user_id !== company.userId || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    if (row.expires_at.getTime() < now.getTime()) throw new ApiError(410, 'ads_grant_expired');
    return row;
  }

  /** GET /v1/ads/grants/:id: the account picker — the login's ad accounts, which are already here. */
  async grant(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.grantRow(client, company, id, now);
      const currency = await this.companyCurrency(client);
      const { rows: existing } = await client.query<{ external_id: string }>(`SELECT external_id FROM ads.accounts WHERE platform = $1 AND status <> 'disconnected'`, [row.platform]);
      const taken = new Set(existing.map((item) => item.external_id));
      return {
        id: row.id,
        platform: row.platform,
        brand: { id: row.brand_id, name: row.brand_name },
        expiresAt: row.expires_at.toISOString(),
        companyCurrency: currency,
        choices: row.choices.map((choice) => ({ ...choice, connected: taken.has(choice.externalId), otherCurrency: choice.currency !== currency })),
      };
    });
  }

  /** POST /v1/ads/grants/:id/accounts { externalIds }: adds the picked ad accounts. Returns their ids. */
  async pick(company: CompanyContext, id: string, body: unknown, now = new Date()): Promise<string[]> {
    this.mockOnly();
    const input = objectWithOnly(body, ['externalIds']);
    const ids = input.externalIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 20 || !ids.every((one) => typeof one === 'string')) throw ApiError.invalidFields([{ field: 'externalIds', code: 'ads_pick_one' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const grant = await this.grantRow(client, company, id, now, true);
      const picked = [...new Set(ids as string[])].map((externalId) => grant.choices.find((choice) => choice.externalId === externalId));
      if (picked.some((choice) => !choice)) throw ApiError.invalidFields([{ field: 'externalIds', code: 'invalid_choice' }]);
      const access = this.box.open(grant.access_token_sealed, this.grantContext(company.tenantId, grant.id, 'access'));
      const refresh = grant.refresh_token_sealed ? this.box.open(grant.refresh_token_sealed, this.grantContext(company.tenantId, grant.id, 'refresh')) : null;
      const created: string[] = [];
      for (const choice of picked as AdAccountChoice[]) {
        const clash = await client.query(`SELECT 1 FROM ads.accounts WHERE platform = $1 AND external_id = $2 AND status <> 'disconnected'`, [grant.platform, choice.externalId]);
        if (clash.rowCount) throw new ApiError(409, 'ads_account_exists');
        const accountId = randomUUID();
        await client.query(
          `INSERT INTO ads.accounts (id, brand_id, platform, mode, external_id, name, currency, access_token_sealed, refresh_token_sealed, token_expires_at, scopes, connected_by, connected_by_name)
           VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [accountId, grant.brand_id, grant.platform, choice.externalId, choice.name.slice(0, 120), choice.currency, ...this.sealed(company.tenantId, accountId, { accessToken: access, refreshToken: refresh }), grant.token_expires_at, grant.scopes, company.userId, company.userName.slice(0, 200)],
        );
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'ad_account', id: accountId, label: `${choice.name} (${grant.platform})` },
          after: { brand: grant.brand_name, platform: grant.platform, account: choice.externalId, currency: choice.currency, mode: 'mock', scopes: grant.scopes.join(' '), accessEnds: grant.token_expires_at.toISOString() },
        });
        created.push(accountId);
      }
      // The grant (with its tokens) is used once.
      await client.query('DELETE FROM ads.grants WHERE id = $1', [grant.id]);
      return created;
    });
  }

  private async reconnected(client: pg.PoolClient, company: CompanyContext, accountId: string, tokens: TokenSet, choices: AdAccountChoice[], now: Date): Promise<string> {
    const row = await this.row(client, company, accountId, true);
    if (!choices.some((choice) => choice.externalId === row.external_id)) throw new ApiError(409, 'ads_reconnect_other_account');
    await client.query(
      `UPDATE ads.accounts SET status = 'connected', status_reason = NULL, access_token_sealed = $2, refresh_token_sealed = $3, token_expires_at = $4, scopes = $5,
         expiry_request_id = NULL, connected_by = $6, connected_by_name = $7, updated_at = now() WHERE id = $1`,
      [row.id, ...this.sealed(row.tenant_id, row.id, tokens), tokens.expiresAt, tokens.scopes, company.userId, company.userName.slice(0, 200)],
    );
    const by: Requester = { type: 'user', id: company.userId, name: company.userName };
    if (row.expiry_request_id) await this.inbox.withdrawByModule(client, row.expiry_request_id, by, 'Reconnected');
    // An "access ended" alert goes; a sync failure alert stays until the next sync works.
    if (row.error_request_id && row.status === 'needs_reconnect') {
      await this.inbox.withdrawByModule(client, row.error_request_id, by, 'Reconnected');
      await client.query('UPDATE ads.accounts SET error_request_id = NULL WHERE id = $1', [row.id]);
    }
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` },
      before: { status: row.status, accessEnds: row.token_expires_at?.toISOString() ?? null },
      after: { status: 'connected', reconnected: true, accessEnds: tokens.expiresAt.toISOString() },
    });
    void now;
    return row.id;
  }

  /**
   * POST /v1/ads/accounts/:id/disconnect: its audiences are deleted on the platform first (while the
   * token works), then the tokens are deleted. Synced campaigns and spend stay (history).
   */
  async disconnect(company: CompanyContext, id: string, beforeDisconnect: (client: pg.PoolClient, row: AdAccountRow) => Promise<{ audiences: number; failed: number }>) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'disconnected') return;
      const audiences = await beforeDisconnect(client, row);
      await client.query(
        `UPDATE ads.accounts SET status = 'disconnected', status_reason = NULL, access_token_sealed = NULL, refresh_token_sealed = NULL, disconnected_at = now(), updated_at = now() WHERE id = $1`,
        [row.id],
      );
      const by: Requester = { type: 'user', id: company.userId, name: company.userName };
      for (const requestId of [row.expiry_request_id, row.error_request_id]) if (requestId) await this.inbox.withdrawByModule(client, requestId, by, 'Disconnected');
      await this.audit.record(client, {
        action: 'delete',
        record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` },
        before: { status: row.status, brand: row.brand_name, account: row.external_id },
        after: { status: 'disconnected', audiencesRemoved: audiences.audiences, audiencesNotRemoved: audiences.failed },
      });
    });
    return { id, status: 'disconnected' };
  }

  // ------------------------------------------------------------ the token check (ads job)

  requester(row: Pick<AdAccountRow, 'connected_by' | 'connected_by_name'>): Requester {
    return { type: 'agent', agentName: AGENTS.ads.name, onBehalfOf: { id: row.connected_by ?? NOBODY, name: row.connected_by_name || AGENTS.ads.name } };
  }

  async localDate(client: pg.PoolClient, at: Date): Promise<string> {
    return (await client.query<{ day: string }>(`SELECT ($1::timestamptz AT TIME ZONE time_zone)::date::text AS day FROM tenant.companies`, [at])).rows[0]?.day ?? at.toISOString().slice(0, 10);
  }

  /** Marks an account "Needs reconnect" (once) and tells the Inbox. */
  async markNeedsReconnect(client: pg.PoolClient, row: AdAccountRow, reason: 'token_expired' | 'refresh_refused' | 'access_revoked'): Promise<void> {
    if (row.status !== 'connected') return;
    await client.query(`UPDATE ads.accounts SET status = 'needs_reconnect', status_reason = $2, updated_at = now() WHERE id = $1`, [row.id, reason]);
    if (row.expiry_request_id) await this.inbox.withdrawByModule(client, row.expiry_request_id, this.requester(row), 'Access ended');
    if (row.error_request_id) await this.inbox.withdrawByModule(client, row.error_request_id, this.requester(row), 'Access ended');
    const requestId = await this.inbox.raise(client, {
      type: ADS_ACCOUNT_ALERT,
      title: `${row.name} (${row.platform}): reconnect needed`.slice(0, 200),
      record: { type: 'ad_account', id: row.id, label: row.name },
      requestedBy: this.requester(row),
      after: { account: `${row.name} ${row.external_id}`, platform: row.platform, brand: row.brand_name, problem: reason },
      reasons: [{ code: 'ads_token_expired', params: { account: row.name.slice(0, 120), platform: row.platform } }],
      risk: 'low',
    });
    await client.query('UPDATE ads.accounts SET error_request_id = $2, expiry_request_id = NULL WHERE id = $1', [row.id, requestId]);
    await this.audit.record(client, { action: 'update', record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` }, before: { status: 'connected' }, after: { status: 'needs_reconnect', reason }, actor: SYSTEM });
    row.status = 'needs_reconnect';
  }

  /**
   * A usable access token for a locked, connected account: refreshed when it ends within 10 minutes
   * (platforms with a refresh token), or null (the account is marked "Needs reconnect").
   */
  async usableToken(client: pg.PoolClient, row: AdAccountRow, now: Date): Promise<string | null> {
    if (row.status !== 'connected' || !row.access_token_sealed) return null;
    const left = (row.token_expires_at?.getTime() ?? Infinity) - now.getTime();
    if (left > REFRESH_BEFORE_MS) return this.accessToken(row);
    if (!row.refresh_token_sealed) {
      if (left <= 0) {
        await this.markNeedsReconnect(client, row, 'token_expired');
        return null;
      }
      return this.accessToken(row);
    }
    const refreshed = this.providers[row.platform].refresh(this.box.open(row.refresh_token_sealed, this.sealContext(row.tenant_id, row.id, 'refresh')), now);
    if (!refreshed) {
      await this.markNeedsReconnect(client, row, 'refresh_refused');
      return null;
    }
    const [access, refresh] = this.sealed(row.tenant_id, row.id, refreshed);
    await client.query('UPDATE ads.accounts SET access_token_sealed = $2, refresh_token_sealed = $3, token_expires_at = $4, updated_at = now() WHERE id = $1', [row.id, access, refresh, refreshed.expiresAt]);
    row.access_token_sealed = access;
    row.refresh_token_sealed = refresh;
    row.token_expires_at = refreshed.expiresAt;
    await this.audit.record(client, { action: 'sync', record: { type: 'ad_account', id: row.id, label: `${row.name} (${row.platform})` }, after: { accessRenewed: true, accessEnds: refreshed.expiresAt.toISOString() }, actor: SYSTEM });
    return refreshed.accessToken;
  }

  /** One company's token check: renew short tokens, warn 7 days before a long one ends, mark ended ones. */
  async checkTokens(tenantId: string, now = new Date()): Promise<{ refreshed: number; warned: number; expired: number }> {
    const done = { refreshed: 0, warned: 0, expired: 0 };
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('ads-tokens:' || $1))`, [tenantId]);
      const { rows } = await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.status = 'connected' AND a.token_expires_at IS NOT NULL FOR UPDATE OF a`);
      for (const row of rows) {
        const left = row.token_expires_at!.getTime() - now.getTime();
        if (row.refresh_token_sealed || left <= 0) {
          if (left > REFRESH_BEFORE_MS) continue;
          const token = await this.usableToken(client, row, now);
          if (token) done.refreshed += 1;
          else done.expired += 1;
        } else if (left <= EXPIRY_WARNING_DAYS * 86_400_000 && !row.expiry_request_id) {
          const date = await this.localDate(client, row.token_expires_at!);
          const requestId = await this.inbox.raise(client, {
            type: ADS_ACCOUNT_ALERT,
            title: `${row.name} (${row.platform}): access ends ${date}`.slice(0, 200),
            record: { type: 'ad_account', id: row.id, label: row.name },
            requestedBy: this.requester(row),
            after: { account: `${row.name} ${row.external_id}`, platform: row.platform, brand: row.brand_name, expires: date },
            reasons: [{ code: 'ads_token_expiring', params: { account: row.name.slice(0, 120), platform: row.platform, date } }],
            risk: 'low',
          });
          await client.query('UPDATE ads.accounts SET expiry_request_id = $2 WHERE id = $1', [row.id, requestId]);
          done.warned += 1;
        }
      }
    });
    return done;
  }
}

function slug(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9]+/g, '')
      .toLowerCase()
      .slice(0, 20) || 'brand'
  );
}

/** "1234.5000" → "1234.5" (no trailing zeros), as the spend module shows amounts. */
export function trimAmount(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}
