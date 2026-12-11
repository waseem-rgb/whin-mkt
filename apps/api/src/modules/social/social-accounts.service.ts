// M12-01: connected social accounts. A brand connects Facebook Pages, Instagram business accounts,
// LinkedIn pages, X and YouTube channels through each network's OAuth (here: the mock provider and
// its consent page on this app — no network is ever called, WD-147). Several accounts per network
// and brand. Tokens are sealed at rest with the integrations SecretBox (bound to the company and
// account) and never shown, logged or audited. A background check (every 10 minutes):
//   - refreshes short tokens that have a refresh token (X, YouTube) shortly before they expire;
//   - tells the Inbox 7 days before a long-lived token (Facebook, Instagram, LinkedIn) expires;
//   - marks an expired or refused account "Needs reconnect" and tells the Inbox.
// Reconnecting (OAuth again, same account) puts it back and closes its alerts.
// M20-07: TikTok joins as a practice network; live connections (Facebook, Instagram, LinkedIn, TikTok,
// YouTube; not X) use the network's real OAuth through social-live.ts, only with the server's developer
// app keys, the company's Live sending switch and never on a pilot site (WD-312).
// Who may post: everyone whose role may (sends:send) and who sees the brand, or only the people
// listed for the account. Connecting, reconnecting, disconnecting and choosing posters need
// integrations:manage; reading needs channels:view. Agency: their brands only.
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
import { permissionsOf } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import type { Requester } from '../inbox/inbox-types.js';
import { hashOAuthState, newOAuthState, OAUTH_STATE_MINUTES, plausibleOAuthState } from '../integrations/mock-oauth.js';
import { SecretBox } from '../integrations/secret-box.js';
import { EXPIRY_WARNING_DAYS, isNetwork, NETWORK_RULES, NETWORKS, type Network } from './social-networks.js';
import { mockProviders, type ProviderAccount, type PublishResult, type SocialProvider, type TokenSet } from './social-providers.js';
import { mocksAllowed } from '../../mocks.js';
import { LiveSendingService } from '../channels/live-sending.service.js';
import { accountsAnswer, accountsRequest, appKeys, APP_KEY_ENV, authorizeUrl as liveAuthorizeUrl, isLiveNetwork, LIVE_NETWORKS, type LivePublishStop, liveSocialCallsAllowed, publishAnswer, publishRequest, refreshRequest, sendLive, tokenAnswer, tokenRequest } from './social-live.js';

/** M20-07: why a live connection is refused (messages in errors/messages-channels.ts). */
type SocialLiveRefusal = 'social_live_pilot' | 'social_live_network_not_built' | 'social_live_keys_missing' | 'live_sending_off';

export const SOCIAL_TOKEN = 'social.token';
const STATE_MINUTES = OAUTH_STATE_MINUTES;
const REFRESH_BEFORE_MS = 10 * 60_000;
const LANGUAGES = ['en', 'ar', 'hi'] as const;
const NOBODY = '00000000-0000-0000-0000-000000000000';

export type AccountRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  network: Network;
  mode: 'mock' | 'live';
  external_id: string;
  handle: string;
  display_name: string;
  language: 'en' | 'ar' | 'hi';
  status: 'connected' | 'needs_reconnect' | 'disconnected';
  status_reason: string | null;
  access_token_sealed: string | null;
  refresh_token_sealed: string | null;
  token_expires_at: Date | null;
  scopes: string[];
  post_access: 'all' | 'listed';
  expiry_request_id: string | null;
  reconnect_request_id: string | null;
  last_refreshed_at: Date | null;
  connected_by: string | null;
  connected_by_name: string;
  connected_at: Date;
  sample: boolean;
};

export const ACCOUNT_SELECT = `SELECT a.*, b.name AS brand_name FROM social.accounts a JOIN tenant.brands b ON b.id = a.brand_id`;

/** What the screens show of an account's state: Connected, Expiring soon, Needs reconnect, Disconnected. */
export function accountState(row: Pick<AccountRow, 'status' | 'token_expires_at' | 'refresh_token_sealed'>, now = new Date()): 'connected' | 'expiring' | 'needs_reconnect' | 'disconnected' {
  if (row.status !== 'connected') return row.status;
  if (!row.refresh_token_sealed && row.token_expires_at && row.token_expires_at.getTime() - now.getTime() <= EXPIRY_WARNING_DAYS * 86_400_000) return 'expiring';
  return 'connected';
}

type Member = { id: string; name: string; role: RoleKey; brand_ids: string[] | null };

@Injectable()
export class SocialAccountsService implements OnModuleInit {
  private readonly box: SecretBox;
  readonly providers: Record<Network, SocialProvider>;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LiveSendingService) private readonly liveSending: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
    this.providers = mockProviders(config.integrationsKey, config.webOrigin);
  }

  onModuleInit(): void {
    this.inbox.registerType(SOCIAL_TOKEN, {
      permission: 'integrations:manage',
      notice: true,
      describe: {
        name: { en: 'Social account access', ar: 'صلاحية حساب التواصل الاجتماعي', hi: 'सोशल खाते की पहुँच' },
        fields: {
          account: { en: 'Account', ar: 'الحساب', hi: 'खाता' },
          network: { en: 'Network', ar: 'الشبكة', hi: 'नेटवर्क' },
          brand: { en: 'Brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
          expires: { en: 'Access ends', ar: 'تنتهي الصلاحية', hi: 'पहुँच ख़त्म होगी' },
        },
        reasons: {
          social_token_expiring: {
            en: 'Access to {account} on {network} ends on {date}. Reconnect it in Social media › Accounts before then, or its posts will not go out.',
            ar: 'تنتهي صلاحية الوصول إلى {account} على {network} في {date}. أعد ربطه من وسائل التواصل الاجتماعي › الحسابات قبل ذلك، وإلا فلن تُنشر منشوراته.',
            hi: '{network} पर {account} की पहुँच {date} को ख़त्म होगी। उससे पहले सोशल मीडिया › खाते में इसे दोबारा जोड़ें, वरना इसकी पोस्ट नहीं जाएँगी।',
          },
          social_token_expired: {
            en: 'Access to {account} on {network} has ended. It needs to be reconnected in Social media › Accounts; its scheduled posts wait until then.',
            ar: 'انتهت صلاحية الوصول إلى {account} على {network}. يجب إعادة ربطه من وسائل التواصل الاجتماعي › الحسابات؛ وتنتظر منشوراته المجدولة حتى ذلك الحين.',
            hi: '{network} पर {account} की पहुँच ख़त्म हो गई है। इसे सोशल मीडिया › खाते में दोबारा जोड़ना होगा; तब तक इसकी शेड्यूल पोस्ट रुकी रहेंगी।',
          },
        },
      },
    });
  }

  private sealContext(tenantId: string, id: string, what: 'access' | 'refresh'): string {
    return `${tenantId}/social-account/${id}/${what}`;
  }

  /** The plain access token, for the publisher only (never returned by the API). */
  accessToken(row: AccountRow): string | null {
    return row.access_token_sealed ? this.box.open(row.access_token_sealed, this.sealContext(row.tenant_id, row.id, 'access')) : null;
  }

  private provider(network: Network): SocialProvider {
    return this.providers[network];
  }

  private mockOnly(): void {
    // Live connections are not built: no app keys, no network is called (WD-147).
    if (!mocksAllowed(this.config)) throw new ApiError(409, 'social_live_not_built');
  }

  // ------------------------------------------------------------ people and access

  async members(client: pg.PoolClient): Promise<Member[]> {
    const { rows } = await client.query<Member>(
      `SELECT u.id, u.name, m.role,
              CASE WHEN m.role = 'agency' THEN coalesce((SELECT array_agg(mb.brand_id) FROM identity.membership_brands mb WHERE mb.user_id = m.user_id), '{}') END AS brand_ids
         FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id ORDER BY u.name`,
    );
    return rows;
  }

  /** People who could post to an account of this brand (their role may post and they see the brand). */
  possiblePosters(members: Member[], brandId: string): Member[] {
    return members.filter((member) => permissionsOf(member.role).includes('sends:send') && (member.brand_ids === null || member.brand_ids.includes(brandId)));
  }

  async postersOf(client: pg.PoolClient, accountIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
    const out = new Map<string, { id: string; name: string }[]>();
    if (!accountIds.length) return out;
    const { rows } = await client.query<{ account_id: string; id: string; name: string }>(
      'SELECT p.account_id, u.id, u.name FROM social.account_posters p JOIN identity.users u ON u.id = p.user_id WHERE p.account_id = ANY($1::uuid[]) ORDER BY u.name',
      [accountIds],
    );
    for (const row of rows) out.set(row.account_id, [...(out.get(row.account_id) ?? []), { id: row.id, name: row.name }]);
    return out;
  }

  /**
   * M12 system test MF2: whether a person (by id, e.g. the one who sent a post for approval or wrote an
   * answer) may still post to the account now: still a member, a role that may send, sees the brand,
   * and is allowed on the account. Checked again when the post or answer goes out.
   */
  async personMayPost(client: pg.PoolClient, userId: string | null, account: Pick<AccountRow, 'brand_id' | 'post_access' | 'id'>): Promise<boolean> {
    if (!userId) return false;
    const member = (await client.query<{ role: RoleKey; brand_ids: string[] | null }>(
      `SELECT m.role, CASE WHEN m.role = 'agency' THEN coalesce((SELECT array_agg(mb.brand_id) FROM identity.membership_brands mb WHERE mb.user_id = m.user_id), '{}') END AS brand_ids
         FROM identity.memberships m WHERE m.user_id = $1 AND m.tenant_id = current_setting('app.tenant_id')::uuid`,
      [userId],
    )).rows[0];
    if (!member || !permissionsOf(member.role).includes('sends:send')) return false;
    if (member.brand_ids !== null && !member.brand_ids.includes(account.brand_id)) return false;
    if (account.post_access === 'all') return true;
    return (await client.query('SELECT 1 FROM social.account_posters WHERE account_id = $1 AND user_id = $2', [account.id, userId])).rowCount === 1;
  }

  /** Whether this person may post to the account (R-ROLE-1, checked again on every post: personMayPost). */
  mayPost(company: CompanyContext, row: Pick<AccountRow, 'brand_id' | 'post_access' | 'id'>, posters: Map<string, { id: string }[]>): boolean {
    if (!can(company, 'sends:send') || !mayUseBrand(company, row.brand_id)) return false;
    return row.post_access === 'all' || (posters.get(row.id) ?? []).some((person) => person.id === company.userId);
  }

  view(row: AccountRow, company: CompanyContext, posters: Map<string, { id: string; name: string }[]>, now = new Date()) {
    return {
      id: row.id,
      brand: { id: row.brand_id, name: row.brand_name },
      network: row.network,
      mode: row.mode,
      handle: row.handle,
      displayName: row.display_name,
      language: row.language,
      status: row.status,
      state: accountState(row, now),
      statusReason: row.status_reason,
      tokenExpiresAt: row.token_expires_at?.toISOString() ?? null,
      refreshes: row.refresh_token_sealed !== null,
      lastRefreshedAt: row.last_refreshed_at?.toISOString() ?? null,
      scopes: row.scopes,
      postAccess: row.post_access,
      posters: posters.get(row.id) ?? [],
      canPost: row.status !== 'disconnected' && this.mayPost(company, row, posters),
      connectedBy: row.connected_by_name,
      connectedAt: row.connected_at.toISOString(),
      sample: row.sample,
    };
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<AccountRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1${lock ? ' FOR UPDATE OF a' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/social/accounts: the brands' accounts (not disconnected), with who may post. */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.status <> 'disconnected' ORDER BY b.name, a.network, a.display_name`);
      const visible = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const posters = await this.postersOf(client, visible.map((row) => row.id));
      const canConnect = can(company, 'integrations:manage');
      const members = canConnect ? await this.members(client) : [];
      const { rows: brands } = await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      return {
        items: visible.map((row) => this.view(row, company, posters, now)),
        brands: brands.filter((brand) => mayUseBrand(company, brand.id)).map((brand) => ({ id: brand.id, name: brand.name, language: brand.default_language, people: canConnect ? this.possiblePosters(members, brand.id).map((member) => ({ id: member.id, name: member.name, role: member.role })) : [] })),
        networks: NETWORKS.map((network) => ({ network, scopes: NETWORK_RULES[network].scopes, refreshes: NETWORK_RULES[network].token.refresh, live: isLiveNetwork(network) })),
        live: await this.liveView(company.tenantId),
        warningDays: EXPIRY_WARNING_DAYS,
        canConnect,
      };
    });
  }

  // ------------------------------------------------------------ OAuth

  /**
   * POST /v1/social/accounts/connect { brandId, network, language?, live?, accountId? (reconnect) } → the
   * network's consent page. Practice (mock) accounts as before. M20-07: a live connection needs a
   * network with a live adapter (not X), the server's developer app keys for it, the company's Live
   * sending switch, and not a pilot site; otherwise it is refused with the reason (and audited).
   */
  async start(company: CompanyContext, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['brandId', 'network', 'language', 'accountId', 'live']);
    if (input.live !== undefined && typeof input.live !== 'boolean') throw ApiError.invalidFields([{ field: 'live', code: 'invalid_choice' }]);
    const outcome = await this.database.inTenant(company.tenantId, async (client) => {
      let brandId: string;
      let network: Network;
      let language: 'en' | 'ar' | 'hi';
      let reconnect: string | null = null;
      let live = input.live === true;
      if (input.accountId !== undefined) {
        const account = await this.row(client, company, String(input.accountId));
        if (account.status === 'disconnected') throw new ApiError(409, 'social_account_disconnected');
        ({ brand_id: brandId, network, language } = account);
        reconnect = account.id;
        live = account.mode === 'live';
      } else {
        if (!isNetwork(input.network)) throw ApiError.invalidFields([{ field: 'network', code: 'invalid_choice' }]);
        network = input.network;
        const brand = isUuid(input.brandId) ? (await client.query<{ id: string; default_language: 'en' | 'ar' | 'hi' }>(`SELECT id, default_language FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0] : undefined;
        if (!brand || !mayUseBrand(company, brand.id)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
        brandId = brand.id;
        if (input.language !== undefined && !(LANGUAGES as readonly unknown[]).includes(input.language)) throw ApiError.invalidFields([{ field: 'language', code: 'invalid_choice' }]);
        language = (input.language as 'en' | 'ar' | 'hi' | undefined) ?? brand.default_language;
      }
      const brandName = (await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [brandId])).rows[0]!.name;
      if (live) {
        const refused = await this.liveRefusal(company.tenantId, network);
        if (refused) return { refused, network, brandId, brandName };
      } else this.mockOnly();
      const state = newOAuthState();
      await client.query(`DELETE FROM social.oauth_states WHERE expires_at < now() - interval '1 day'`);
      await client.query(
        `INSERT INTO social.oauth_states (state_hash, brand_id, network, language, reconnect_account_id, user_id, expires_at, mode) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [hashOAuthState(state), brandId, network, language, reconnect, company.userId, new Date(now.getTime() + STATE_MINUTES * 60_000), live ? 'live' : 'mock'],
      );
      const redirectUri = `${this.config.webOrigin}/social/connect/callback`;
      const authorizeUrl = live && isLiveNetwork(network) ? liveAuthorizeUrl(network, appKeys(network)!, state, redirectUri) : this.provider(network).authorizeUrl({ state, redirectUri, hint: brandName });
      if (live) {
        await this.audit.record(client, { action: 'test', record: { type: 'social_account', id: reconnect, label: `${brandName} (${network})` }, after: { brand: brandName, network, mode: 'live', step: 'consent_started' } });
      }
      return { refused: null, authorizeUrl, network, reconnect: reconnect !== null };
    });
    if (outcome.refused) {
      // The refusal is kept in the log in its own transaction (the request itself fails).
      const refused = outcome.refused;
      await this.database.inTenant(company.tenantId, (client) =>
        this.audit.record(client, { action: 'refuse', record: { type: 'social_account', label: `${outcome.brandName} (${outcome.network})` }, after: { brand: outcome.brandName, network: outcome.network, mode: 'live', reason: refused.code } }),
      );
      throw new ApiError(409, refused.code, [], {}, refused.details);
    }
    return { authorizeUrl: outcome.authorizeUrl!, network: outcome.network, reconnect: outcome.reconnect! };
  }

  /** M20-07: why a live connection cannot start now, or null when it may (WD-312). */
  private async liveRefusal(tenantId: string, network: Network): Promise<{ code: SocialLiveRefusal; details?: Record<string, unknown> } | null> {
    if (this.config.pilotMode) return { code: 'social_live_pilot' };
    if (!isLiveNetwork(network)) return { code: 'social_live_network_not_built' };
    if (!appKeys(network)) return { code: 'social_live_keys_missing', details: { keys: APP_KEY_ENV[network] } };
    if (!(await this.liveSending.allowed(tenantId))) return { code: 'live_sending_off' };
    return null;
  }

  /** M20-07: what the connect window shows about live connections. */
  async liveView(tenantId: string) {
    return {
      pilot: this.config.pilotMode,
      liveSending: await this.liveSending.allowed(tenantId),
      networks: LIVE_NETWORKS.map((network) => ({ network, keysPresent: appKeys(network) !== null })),
    };
  }

  private async stateRow(client: pg.PoolClient, company: CompanyContext, state: unknown, now: Date, lock: boolean) {
    if (!plausibleOAuthState(state)) throw new ApiError(400, 'social_oauth_state_invalid');
    const { rows } = await client.query<{ id: string; brand_id: string; network: Network; mode: 'mock' | 'live'; language: 'en' | 'ar' | 'hi'; reconnect_account_id: string | null; user_id: string; expires_at: Date; used_at: Date | null; brand_name: string }>(
      `SELECT s.*, b.name AS brand_name FROM social.oauth_states s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.state_hash = $1${lock ? ' FOR UPDATE OF s' : ''}`,
      [hashOAuthState(state)],
    );
    const row = rows[0];
    if (!row || row.user_id !== company.userId || row.used_at || row.expires_at.getTime() < now.getTime()) throw new ApiError(400, 'social_oauth_state_invalid');
    return row;
  }

  /** GET /v1/social/mock/:network/consent?state=: what the mock network's consent page shows. */
  async mockConsent(company: CompanyContext, network: string, state: unknown, now = new Date()) {
    this.mockOnly();
    if (!isNetwork(network)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, state, now, false);
      if (row.network !== network) throw new ApiError(400, 'social_oauth_state_invalid');
      return { network, appName: 'WHIN-MKT', scopes: NETWORK_RULES[network].scopes, accounts: this.provider(network).sampleAccounts(row.brand_name).map((account, index) => ({ index, ...account })), reconnect: row.reconnect_account_id !== null };
    });
  }

  /** POST /v1/social/mock/:network/authorize { state, account, allow }: the mock network's answer (a redirect back here). */
  async mockAuthorize(company: CompanyContext, network: string, body: unknown, now = new Date()) {
    this.mockOnly();
    if (!isNetwork(network)) throw ApiError.notFound();
    const input = objectWithOnly(body, ['state', 'account', 'allow']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, input.state, now, false);
      if (row.network !== network) throw new ApiError(400, 'social_oauth_state_invalid');
      const params = new URLSearchParams({ state: String(input.state), network });
      if (input.allow !== true) params.set('error', 'access_denied');
      else {
        const account = this.provider(network).sampleAccounts(row.brand_name)[Number(input.account)];
        if (!account) throw ApiError.invalidFields([{ field: 'account', code: 'invalid_choice' }]);
        params.set('code', this.provider(network).issueCode(String(input.state), account, now));
      }
      return { redirectUrl: `${this.config.webOrigin}/social/connect/callback?${params.toString()}` };
    });
  }

  /** POST /v1/social/accounts/callback { state, code?, error? }: the network's answer → the account connected (or reconnected). */
  async callback(company: CompanyContext, body: unknown, now = new Date()) {
    const input = objectWithOnly(body, ['state', 'code', 'error', 'network']);
    // The state is used up in its own transaction first, so a refused or failed answer (deny, a bad
    // code, a clash) can never be tried again with it (WD-147: used once; M12 system test CW1).
    const state = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.stateRow(client, company, input.state, now, true);
      await client.query('UPDATE social.oauth_states SET used_at = now() WHERE id = $1', [row.id]);
      return row;
    });
    if (state.mode !== 'live') this.mockOnly();
    if (input.error !== undefined || typeof input.code !== 'string') throw new ApiError(400, 'social_oauth_denied');
    // M20-07: a live connection exchanges the code with the network itself (outside the transaction).
    const answer = state.mode === 'live' ? await this.liveExchange(company, state.network, input.code, now) : this.provider(state.network).exchangeCode(input.code, String(input.state), now);
    if (!answer) throw new ApiError(400, 'social_oauth_code_invalid');
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      if (state.reconnect_account_id) return this.reconnected(client, company, state.reconnect_account_id, answer, now);
      const clash = await client.query('SELECT 1 FROM social.accounts WHERE network = $1 AND external_id = $2 AND status <> $3', [state.network, answer.account.externalId, 'disconnected']);
      if (clash.rowCount) throw new ApiError(409, 'social_account_exists');
      const accountId = randomUUID();
      await client.query(
        `INSERT INTO social.accounts (id, brand_id, network, mode, external_id, handle, display_name, language, access_token_sealed, refresh_token_sealed, token_expires_at, scopes, connected_by, connected_by_name)
         VALUES ($1, $2, $3, $14, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [accountId, state.brand_id, state.network, answer.account.externalId, answer.account.handle, answer.account.displayName, state.language, ...this.sealed(company.tenantId, accountId, answer.tokens), answer.tokens.expiresAt, answer.tokens.scopes, company.userId, company.userName.slice(0, 200), state.mode],
      );
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'social_account', id: accountId, label: `${answer.account.displayName} (${state.network})` },
        after: { brand: state.brand_name, network: state.network, handle: answer.account.handle, mode: state.mode, scopes: answer.tokens.scopes.join(' '), accessEnds: answer.tokens.expiresAt.toISOString() },
      });
      return accountId;
    });
    return this.get(company, id);
  }

  /**
   * M20-07: the live code exchange — the token, Meta's long-lived token, then the account the token may
   * post to (a Facebook Page or Instagram business account posts with the Page's own token). Checked
   * again here: the gate may have closed since the consent page opened.
   */
  private async liveExchange(company: CompanyContext, network: Network, code: string, now: Date): Promise<{ tokens: TokenSet; account: ProviderAccount }> {
    const refused = await this.liveRefusal(company.tenantId, network);
    if (refused) throw new ApiError(409, refused.code, [], {}, refused.details);
    if (!isLiveNetwork(network)) throw new ApiError(409, 'social_live_network_not_built');
    if (!liveSocialCallsAllowed()) throw new ApiError(409, 'social_live_calls_off');
    const keys = appKeys(network)!;
    try {
      let tokens = tokenAnswer(network, await sendLive(tokenRequest(network, keys, code, `${this.config.webOrigin}/social/connect/callback`)), now);
      if (!tokens) throw new ApiError(400, 'social_oauth_code_invalid');
      if (network === 'facebook' || network === 'instagram') tokens = tokenAnswer(network, await sendLive(refreshRequest(network, keys, tokens.accessToken)), now) ?? tokens;
      const accounts = accountsAnswer(network, await sendLive(accountsRequest(network, tokens.accessToken)));
      const first = accounts[0];
      if (!first) throw new ApiError(409, 'social_live_no_account');
      const { token, ...account } = first;
      return { tokens: { accessToken: token ?? tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scopes: tokens.scopes }, account: { externalId: account.externalId.slice(0, 100), handle: account.handle.slice(0, 100), displayName: account.displayName.slice(0, 120) } };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, 'social_live_unreachable');
    }
  }

  private sealed(tenantId: string, id: string, tokens: TokenSet): [string, string | null] {
    return [this.box.seal(tokens.accessToken, this.sealContext(tenantId, id, 'access')), tokens.refreshToken ? this.box.seal(tokens.refreshToken, this.sealContext(tenantId, id, 'refresh')) : null];
  }

  private async reconnected(client: pg.PoolClient, company: CompanyContext, accountId: string, answer: { tokens: TokenSet; account: ProviderAccount }, now: Date): Promise<string> {
    const row = await this.row(client, company, accountId, true);
    if (row.external_id !== answer.account.externalId) throw new ApiError(409, 'social_reconnect_other_account');
    await client.query(
      `UPDATE social.accounts SET status = 'connected', status_reason = NULL, access_token_sealed = $2, refresh_token_sealed = $3, token_expires_at = $4, scopes = $5,
         expiry_request_id = NULL, reconnect_request_id = NULL, last_refreshed_at = $6, connected_by = $7, connected_by_name = $8, updated_at = now() WHERE id = $1`,
      [row.id, ...this.sealed(row.tenant_id, row.id, answer.tokens), answer.tokens.expiresAt, answer.tokens.scopes, now, company.userId, company.userName.slice(0, 200)],
    );
    const by: Requester = { type: 'user', id: company.userId, name: company.userName };
    for (const requestId of [row.expiry_request_id, row.reconnect_request_id]) if (requestId) await this.inbox.withdrawByModule(client, requestId, by, 'Reconnected');
    // Posts that failed only because access had ended may be tried again from the post (Retry).
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'social_account', id: row.id, label: `${row.display_name} (${row.network})` },
      before: { status: row.status, accessEnds: row.token_expires_at?.toISOString() ?? null },
      after: { status: 'connected', reconnected: true, accessEnds: answer.tokens.expiresAt.toISOString() },
    });
    return row.id;
  }

  /** GET /v1/social/accounts/:id */
  async get(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const posters = await this.postersOf(client, [row.id]);
      const canConnect = can(company, 'integrations:manage');
      const people = canConnect ? this.possiblePosters(await this.members(client), row.brand_id).map((member) => ({ id: member.id, name: member.name, role: member.role })) : [];
      return { ...this.view(row, company, posters, now), people, canConnect };
    });
  }

  /** PUT /v1/social/accounts/:id/access { postAccess: 'all' | 'listed', posterIds } */
  async updateAccess(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['postAccess', 'posterIds']);
    if (input.postAccess !== 'all' && input.postAccess !== 'listed') throw ApiError.invalidFields([{ field: 'postAccess', code: 'invalid_choice' }]);
    const ids = input.posterIds === undefined ? [] : input.posterIds;
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every(isUuid)) throw ApiError.invalidFields([{ field: 'posterIds', code: 'social_posters_invalid' }]);
    const posterIds = [...new Set(ids as string[])];
    if (input.postAccess === 'listed' && posterIds.length === 0) throw ApiError.invalidFields([{ field: 'posterIds', code: 'social_posters_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'disconnected') throw new ApiError(409, 'social_account_disconnected');
      const allowed = new Set(this.possiblePosters(await this.members(client), row.brand_id).map((member) => member.id));
      if (posterIds.some((person) => !allowed.has(person))) throw ApiError.invalidFields([{ field: 'posterIds', code: 'social_posters_invalid' }]);
      const before = (await this.postersOf(client, [row.id])).get(row.id) ?? [];
      const keep = input.postAccess === 'listed' ? posterIds : [];
      await client.query('DELETE FROM social.account_posters WHERE account_id = $1 AND NOT (user_id = ANY($2::uuid[]))', [row.id, keep]);
      for (const person of keep) await client.query('INSERT INTO social.account_posters (account_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [row.id, person, company.userId]);
      await client.query('UPDATE social.accounts SET post_access = $2, updated_at = now() WHERE id = $1', [row.id, input.postAccess]);
      const after = (await this.postersOf(client, [row.id])).get(row.id) ?? [];
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'social_account', id: row.id, label: `${row.display_name} (${row.network})` },
        before: { postAccess: row.post_access, posters: before.map((person) => person.name).join(', ') },
        after: { postAccess: input.postAccess as string, posters: after.map((person) => person.name).join(', ') },
      });
    });
    return this.get(company, id);
  }

  /** POST /v1/social/accounts/:id/disconnect: the tokens are deleted; its waiting posts fail on it (with an alert). */
  async disconnect(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'disconnected') return;
      await client.query(
        `UPDATE social.accounts SET status = 'disconnected', status_reason = NULL, access_token_sealed = NULL, refresh_token_sealed = NULL, disconnected_at = now(), updated_at = now() WHERE id = $1`,
        [row.id],
      );
      await client.query('DELETE FROM social.account_posters WHERE account_id = $1', [row.id]);
      const by: Requester = { type: 'user', id: company.userId, name: company.userName };
      for (const requestId of [row.expiry_request_id, row.reconnect_request_id]) if (requestId) await this.inbox.withdrawByModule(client, requestId, by, 'Disconnected');
      await this.audit.record(client, {
        action: 'delete',
        record: { type: 'social_account', id: row.id, label: `${row.display_name} (${row.network})` },
        before: { status: row.status, brand: row.brand_name, handle: row.handle },
        after: { status: 'disconnected' },
      });
    });
    return { id, status: 'disconnected' };
  }

  // ------------------------------------------------------------ the token check (background)

  private requester(row: AccountRow): Requester {
    return { type: 'agent', agentName: AGENTS.social.name, onBehalfOf: { id: row.connected_by ?? NOBODY, name: row.connected_by_name || AGENTS.social.name } };
  }

  /** Marks an account "Needs reconnect" (once) and tells the Inbox. Used by the check and the publisher. */
  async markNeedsReconnect(client: pg.PoolClient, row: AccountRow, reason: 'token_expired' | 'refresh_refused' | 'publish_refused'): Promise<void> {
    if (row.status !== 'connected') return;
    const date = await this.localDate(client, row.token_expires_at ?? new Date());
    await client.query(`UPDATE social.accounts SET status = 'needs_reconnect', status_reason = $2, updated_at = now() WHERE id = $1`, [row.id, reason]);
    if (row.expiry_request_id) await this.inbox.withdrawByModule(client, row.expiry_request_id, this.requester(row), 'Access ended');
    const requestId = await this.inbox.raise(client, {
      type: SOCIAL_TOKEN,
      title: `${row.display_name} (${row.network}): reconnect needed`.slice(0, 200),
      record: { type: 'social_account', id: row.id, label: row.display_name },
      requestedBy: this.requester(row),
      after: { account: `${row.display_name} ${row.handle}`, network: row.network, brand: row.brand_name, expires: date },
      reasons: [{ code: 'social_token_expired', params: { account: row.display_name.slice(0, 120), network: row.network } }],
      risk: 'low',
    });
    await client.query('UPDATE social.accounts SET reconnect_request_id = $2, expiry_request_id = NULL WHERE id = $1', [row.id, requestId]);
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'social_account', id: row.id, label: `${row.display_name} (${row.network})` },
      before: { status: 'connected' },
      after: { status: 'needs_reconnect', reason },
      actor: SYSTEM,
    });
  }

  private async localDate(client: pg.PoolClient, at: Date): Promise<string> {
    return (await client.query<{ day: string }>(`SELECT ($1::timestamptz AT TIME ZONE time_zone)::date::text AS day FROM tenant.companies`, [at])).rows[0]?.day ?? at.toISOString().slice(0, 10);
  }

  /**
   * A new access token from the refresh token (locked row of a network that has one). Refused: the
   * account needs reconnecting. Used by the check and by the publisher just before it posts.
   */
  /** M20-07: a live account's refresh through its network (null: refused, the switch is off, or no answer). */
  private async liveRefresh(row: AccountRow, refreshToken: string, now: Date): Promise<TokenSet | null> {
    const keys = isLiveNetwork(row.network) ? appKeys(row.network) : null;
    if (!keys || !isLiveNetwork(row.network) || !liveSocialCallsAllowed() || !(await this.liveSending.allowed(row.tenant_id))) return null;
    try {
      const tokens = tokenAnswer(row.network, await sendLive(refreshRequest(row.network, keys, refreshToken)), now);
      return tokens ? { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken ?? refreshToken, expiresAt: tokens.expiresAt, scopes: tokens.scopes } : null;
    } catch {
      return null;
    }
  }

  /**
   * M20-07: publishes one version on a live account. Text posts (Facebook Pages, LinkedIn) go out in
   * one request; Instagram, TikTok and YouTube need the media at a public https address, which the
   * asset library does not give yet (WD-312), so they stop with a reason. Never under tests or with
   * the company's Live sending switch off.
   */
  async livePublish(row: AccountRow, input: { text: string; title: string | null; media: { name: string; contentType: string }[] }): Promise<PublishResult | { ok: false; code: LivePublishStop; retry: false }> {
    if (!isLiveNetwork(row.network) || !liveSocialCallsAllowed() || !(await this.liveSending.allowed(row.tenant_id))) return { ok: false, code: 'live_off', retry: false };
    if ((row.network !== 'facebook' && row.network !== 'linkedin') || input.media.length > 0) return { ok: false, code: 'media_not_built', retry: false };
    const account = { externalId: row.external_id, handle: row.handle, displayName: row.display_name };
    try {
      const answer = await sendLive(publishRequest(row.network, { accessToken: this.accessToken(row) ?? '', account, text: input.text, title: input.title, mediaUrls: [] }));
      return publishAnswer(row.network, answer, account);
    } catch {
      return { ok: false, code: 'temporary', retry: true };
    }
  }

  async refresh(client: pg.PoolClient, row: AccountRow, now: Date): Promise<boolean> {
    if (!row.refresh_token_sealed || row.status !== 'connected') return false;
    const refreshToken = this.box.open(row.refresh_token_sealed, this.sealContext(row.tenant_id, row.id, 'refresh'));
    const refreshed = row.mode === 'live' ? await this.liveRefresh(row, refreshToken, now) : this.provider(row.network).refresh(refreshToken, now);
    if (!refreshed) {
      await this.markNeedsReconnect(client, row, 'refresh_refused');
      return false;
    }
    await client.query(
      'UPDATE social.accounts SET access_token_sealed = $2, refresh_token_sealed = $3, token_expires_at = $4, last_refreshed_at = $5, updated_at = now() WHERE id = $1',
      [row.id, ...this.sealed(row.tenant_id, row.id, refreshed), refreshed.expiresAt, now],
    );
    await this.audit.record(client, { action: 'sync', record: { type: 'social_account', id: row.id, label: `${row.display_name} (${row.network})` }, after: { accessRenewed: true, accessEnds: refreshed.expiresAt.toISOString() }, actor: SYSTEM });
    return true;
  }

  /** One company's check: refresh, warn before expiry, mark expired. Returns what it did (tests). */
  async checkTokens(tenantId: string, now = new Date(), only: string[] | null = null): Promise<{ refreshed: number; warned: number; expired: number }> {
    const done = { refreshed: 0, warned: 0, expired: 0 };
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('social-tokens:' || $1))`, [tenantId]);
      const { rows } = await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.status = 'connected' AND a.token_expires_at IS NOT NULL AND ($1::uuid[] IS NULL OR a.id = ANY($1)) FOR UPDATE OF a`, [only]);
      for (const row of rows) {
        const left = row.token_expires_at!.getTime() - now.getTime();
        if (row.refresh_token_sealed) {
          if (left > REFRESH_BEFORE_MS) continue;
          if (await this.refresh(client, row, now)) done.refreshed += 1;
          else done.expired += 1;
        } else if (left <= 0) {
          await this.markNeedsReconnect(client, row, 'token_expired');
          done.expired += 1;
        } else if (left <= EXPIRY_WARNING_DAYS * 86_400_000 && !row.expiry_request_id) {
          const date = await this.localDate(client, row.token_expires_at!);
          const requestId = await this.inbox.raise(client, {
            type: SOCIAL_TOKEN,
            title: `${row.display_name} (${row.network}): access ends ${date}`.slice(0, 200),
            record: { type: 'social_account', id: row.id, label: row.display_name },
            requestedBy: this.requester(row),
            after: { account: `${row.display_name} ${row.handle}`, network: row.network, brand: row.brand_name, expires: date },
            reasons: [{ code: 'social_token_expiring', params: { account: row.display_name.slice(0, 120), network: row.network, date } }],
            risk: 'low',
          });
          await client.query('UPDATE social.accounts SET expiry_request_id = $2 WHERE id = $1', [row.id, requestId]);
          done.warned += 1;
        }
      }
    });
    return done;
  }
}
