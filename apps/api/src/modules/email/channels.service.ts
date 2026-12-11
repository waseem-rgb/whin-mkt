// M06-06, M06-01: Settings › Channels. One email provider set-up per brand (mock or live), its
// credential test and sending limits; the brand's sending domains with their DNS records, the live
// check ("Check now" and the periodic re-check), dedicated/shared IP and the warm-up plan.
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import type { ChannelInput } from './channel-input.js';
import { EMAIL_DELIVERY, type EmailDelivery } from './delivery.js';
import { type CheckedRecord, checkRecords, DNS_RESOLVER, type DnsResolver, domainVerified, isReservedName, normaliseDomain, type RecordStatus } from './dns.js';
import { adapterFor, DEFAULT_LIMITS } from './providers/registry.js';
import type { DnsRecordSpec, ProviderCredentials, ProviderKind, ProviderMode, ProviderSecrets, ProviderSettings } from './providers/types.js';
import { effectiveLimits, warmupPlan, type WarmupPlan } from './warmup.js';
import { mocksAllowed } from '../../mocks.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';

export type ConfigRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  provider: ProviderKind;
  mode: ProviderMode;
  settings: ProviderSettings;
  secrets_encrypted: string | null;
  secret_last4: string | null;
  webhook_secret_encrypted: string | null;
  status: 'not_connected' | 'connected' | 'failed';
  status_reason: string | null;
  last_tested_at: Date | null;
  per_second: number;
  per_day: number;
  ip_mode: 'shared' | 'dedicated';
  sandbox: boolean;
  updated_at: Date;
  /** M20-14: the dedicated IP or pool name, and the promotional pause. */
  ip_pool: string | null;
  promo_paused_at: Date | null;
  promo_paused_reason: 'complaints' | 'hard_bounces' | null;
  promo_pause_request_id: string | null;
  promo_resumed_at: Date | null;
  created_by: string | null;
};

export type DomainRow = {
  id: string;
  brand_id: string;
  domain: string;
  status: 'pending' | 'verified' | 'failed';
  records: CheckedRecord[];
  checked_provider: string | null;
  last_checked_at: Date | null;
  verified_at: Date | null;
  warmup: boolean;
  warmup_started_on: Date | null;
  updated_at: Date;
};

export type ConfigView = {
  id: string;
  provider: ProviderKind;
  mode: ProviderMode;
  settings: ProviderSettings;
  secretLast4: string | null;
  hasWebhookSecret: boolean;
  /** Where the provider posts its events. */
  webhookUrl: string;
  status: ConfigRow['status'];
  statusReason: string | null;
  lastTestedAt: string | null;
  perSecond: number;
  perDay: number;
  ipMode: 'shared' | 'dedicated';
  sandbox: boolean;
  supportsDedicatedIp: boolean;
  updatedAt: string;
};

export type DomainRecordView = Omit<DnsRecordSpec, 'check'> & { status: RecordStatus | 'not_checked'; found: string[] };
export type DomainView = {
  id: string;
  domain: string;
  status: DomainRow['status'];
  records: DomainRecordView[];
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  warmup: boolean;
  warmupPlan: WarmupPlan;
  /** The local mock DNS can be filled for this domain (reserved name, mock mode, not production). */
  mockDnsAvailable: boolean;
};

export type ChannelView = {
  brand: { id: string; name: string };
  config: ConfigView | null;
  domains: DomainView[];
  limits: { perSecond: number; perDay: number; warmupCeiling: number | null } | null;
};

/** "No company": the webhook lookup and the scheduler's company list run with none open. */
export const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const RECHECK_EVERY_MS = 6 * 60 * 60_000;

export const secretContext = (tenantId: string, configId: string, purpose: 'credentials' | 'webhook') => `${tenantId}/email/${configId}/${purpose}`;
export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

@Injectable()
export class ChannelsService implements OnModuleInit {
  readonly box: SecretBox;
  private readonly logger = new Logger('EmailChannels');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DNS_RESOLVER) private readonly resolver: DnsResolver,
    @Inject(EMAIL_DELIVERY) private readonly delivery: EmailDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  // ------------------------------------------------------------ periodic DNS re-check

  onModuleInit(): void {
    // Every 6 hours (and once a minute after start). Not in tests: they call recheckEverywhere.
    registerLoop({ name: 'email.channel-recheck', everyMs: RECHECK_EVERY_MS, firstAfterMs: 60_000, run: () => this.recheckEverywhere() });
  }

  /** Re-checks every domain not checked in the last 6 hours (by the system, audited on change). */
  async recheckEverywhere(now = new Date()): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT email.companies_with_domains() AS id'))).rows);
    let checked = 0;
    for (const { id: tenantId } of rows) {
      const due = await this.database.inTenant(tenantId, (client) =>
        client.query<{ id: string }>(`SELECT id FROM email.sending_domains WHERE last_checked_at IS NULL OR last_checked_at < $1`, [new Date(now.getTime() - RECHECK_EVERY_MS)]),
      );
      for (const domain of due.rows) {
        await this.runCheck(tenantId, domain.id, null);
        checked += 1;
      }
    }
    return checked;
  }

  // ------------------------------------------------------------ reading

  /** Brands the person may see (Agency: theirs only), each with its set-up and domains. */
  async list(company: CompanyContext, now = new Date()): Promise<ChannelView[]> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY lower(name)`,
        [company.brandIds],
      );
      const views: ChannelView[] = [];
      for (const brand of brands.rows) views.push(await this.viewOf(client, company.tenantId, brand, now));
      return views;
    });
  }

  async get(company: CompanyContext, brandId: string, now = new Date()): Promise<ChannelView> {
    return this.database.inTenant(company.tenantId, async (client) => this.viewOf(client, company.tenantId, await this.brand(client, company, brandId), now));
  }

  /** The brand, if this person may see it (else 404: an Agency member never learns of others). */
  async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw ApiError.notFound();
    if (company.brandIds && !company.brandIds.includes(brandId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async configRow(client: pg.PoolClient, brandId: string, lock = false): Promise<ConfigRow | null> {
    const { rows } = await client.query<ConfigRow>(`SELECT * FROM email.provider_configs WHERE brand_id = $1${lock ? ' FOR UPDATE' : ''}`, [brandId]);
    return rows[0] ?? null;
  }

  private async viewOf(client: pg.PoolClient, tenantId: string, brand: { id: string; name: string }, now: Date): Promise<ChannelView> {
    const config = await this.configRow(client, brand.id);
    const domains = await client.query<DomainRow>('SELECT * FROM email.sending_domains WHERE brand_id = $1 ORDER BY domain', [brand.id]);
    const domainViews = domains.rows.map((row) => this.domainView(row, config, now));
    return {
      brand,
      config: config ? this.configView(config) : null,
      domains: domainViews,
      limits: config ? this.limitsOf(config, domains.rows, now) : null,
    };
  }

  /** The limits sending uses: configured, with the strictest running warm-up step as a ceiling. */
  limitsOf(config: ConfigRow, domains: DomainRow[], now: Date) {
    const plans = domains.filter((domain) => domain.status === 'verified').map((domain) => this.planOf(domain, config, now));
    const ceilings = plans.map((plan) => effectiveLimits({ perSecond: config.per_second, perDay: config.per_day }, plan).warmupCeiling).filter((value): value is number => value !== null);
    const ceiling = ceilings.length ? Math.min(...ceilings) : null;
    return { perSecond: config.per_second, perDay: ceiling === null ? config.per_day : Math.min(config.per_day, ceiling), warmupCeiling: ceiling };
  }

  /** Warm-up applies to a new domain (its switch) or whenever the IP is dedicated. */
  planOf(domain: DomainRow, config: ConfigRow | null, now: Date): WarmupPlan {
    // pg reads a date column as local midnight: take its calendar day as a UTC date.
    const started = domain.warmup_started_on;
    const startedOn = started ? new Date(Date.UTC(started.getFullYear(), started.getMonth(), started.getDate())) : null;
    return warmupPlan({ enabled: domain.warmup || config?.ip_mode === 'dedicated', startedOn }, now);
  }

  configView(row: ConfigRow): ConfigView {
    return {
      id: row.id,
      provider: row.provider,
      mode: row.mode,
      settings: row.settings,
      secretLast4: row.secret_last4,
      hasWebhookSecret: row.webhook_secret_encrypted !== null,
      webhookUrl: `${this.config.apiPublicUrl}/v1/email/webhooks/${row.id}`,
      status: row.status,
      statusReason: row.status_reason,
      lastTestedAt: row.last_tested_at?.toISOString() ?? null,
      perSecond: row.per_second,
      perDay: row.per_day,
      ipMode: row.ip_mode,
      sandbox: row.sandbox,
      supportsDedicatedIp: adapterFor(row.provider).supportsDedicatedIp,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** The records the domain needs for the brand's provider, with the last check's result. */
  domainView(row: DomainRow, config: ConfigRow | null, now: Date): DomainView {
    const provider = config?.provider ?? 'mock';
    const specs = adapterFor(provider).dnsRecords(row.domain, config?.settings ?? {});
    const sameProvider = row.checked_provider === provider;
    const records = specs.map(({ check: _check, ...spec }) => {
      const found = sameProvider ? row.records.find((record) => record.kind === spec.kind && record.name === spec.name && record.type === spec.type) : undefined;
      return { ...spec, status: (found?.status ?? 'not_checked') as DomainRecordView['status'], found: found?.found ?? [] };
    });
    return {
      id: row.id,
      domain: row.domain,
      status: row.status,
      records,
      lastCheckedAt: row.last_checked_at?.toISOString() ?? null,
      verifiedAt: row.verified_at?.toISOString() ?? null,
      warmup: row.warmup,
      warmupPlan: this.planOf(row, config, now),
      mockDnsAvailable: mocksAllowed(this.config) && isReservedName(row.domain) && (config?.mode ?? 'mock') === 'mock',
    };
  }

  // ------------------------------------------------------------ the provider set-up

  /**
   * Saves the brand's provider set-up. Secrets are sealed and never returned; a saved secret never
   * moves to another provider or mode (they must be typed again). Any change needs a new test.
   */
  async save(company: CompanyContext, brandId: string, input: ChannelInput): Promise<ChannelView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      let current = await this.configRow(client, brandId, true);
      const created = !current;
      if (!current) {
        const defaults = DEFAULT_LIMITS[input.provider];
        const inserted = await client.query<ConfigRow>(
          `INSERT INTO email.provider_configs (brand_id, provider, mode, per_second, per_day, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
          [brandId, input.provider, input.mode, defaults.perSecond, defaults.perDay, company.userId],
        );
        current = inserted.rows[0]!;
      }
      const adapter = adapterFor(input.provider);
      const moves = current.provider !== input.provider || current.mode !== input.mode;
      let secrets: ProviderSecrets | null = null;
      if (input.secrets !== undefined) secrets = input.secrets;
      else if (!moves && current.secrets_encrypted) secrets = this.openSecrets(current);
      if (input.mode === 'live') {
        // Pilot (test) site: every email goes to the shared test mailbox; a real provider is refused.
        if (this.config.pilotMode) throw new ApiError(409, 'pilot_live_provider_refused');
        const missing = adapter.requiredSecrets.filter((key) => !secrets?.[key]);
        if (missing.length) throw new ApiError(422, 'credential_required', missing.map((key) => ({ field: `secrets.${key}`, code: 'credential_required' as const })));
      }
      const hasSecrets = secrets !== null && Object.keys(secrets).length > 0;
      const sealed = hasSecrets ? this.box.seal(JSON.stringify(secrets), secretContext(company.tenantId, current.id, 'credentials')) : null;
      const main = adapter.mainSecret && secrets?.[adapter.mainSecret] ? lastFour(secrets[adapter.mainSecret]!) : hasSecrets ? lastFour(Object.values(secrets!)[0]!) : null;
      const webhookSecret = current.webhook_secret_encrypted ?? this.box.seal(newWebhookSecret(), secretContext(company.tenantId, current.id, 'webhook'));
      const changedLink = moves || input.secrets !== undefined || JSON.stringify(input.settings) !== JSON.stringify(current.settings);
      await client.query(
        `UPDATE email.provider_configs
            SET provider = $2, mode = $3, settings = $4, secrets_encrypted = $5, secret_last4 = $6, webhook_secret_encrypted = $7,
                per_second = $8, per_day = $9, ip_mode = $10, sandbox = $11,
                status = CASE WHEN $12 THEN 'not_connected' ELSE status END,
                status_reason = CASE WHEN $12 THEN NULL ELSE status_reason END,
                updated_by = $13, updated_at = now()
          WHERE id = $1`,
        [current.id, input.provider, input.mode, JSON.stringify(input.settings), sealed, main, webhookSecret, input.perSecond, input.perDay, input.ipMode, input.sandbox, changedLink || created, company.userId],
      );
      // Another provider needs other DNS records: the brand's domains are checked again.
      if (current.provider !== input.provider) {
        await client.query(
          `UPDATE email.sending_domains SET status = 'pending', records = '[]', checked_provider = NULL, verified_at = NULL, warmup_started_on = NULL,
                  status_changed_at = now(), updated_by = $2, updated_at = now() WHERE brand_id = $1`,
          [brandId, company.userId],
        );
      }
      const before = created ? null : auditView(current);
      await this.audit.record(client, {
        action: created ? 'create' : 'update',
        record: { type: 'email_provider', id: current.id, label: brand.name },
        before,
        after: { provider: input.provider, mode: input.mode, ...input.settings, keyEnding: main, perSecond: input.perSecond, perDay: input.perDay, ipMode: input.ipMode, sandbox: input.sandbox },
      });
    });
    return this.get(company, brandId);
  }

  /** The plain secrets, only for the adapter that sends them. */
  openSecrets(row: Pick<ConfigRow, 'secrets_encrypted' | 'tenant_id' | 'id'>): ProviderSecrets {
    if (!row.secrets_encrypted) return {};
    return JSON.parse(this.box.open(row.secrets_encrypted, secretContext(row.tenant_id, row.id, 'credentials'))) as ProviderSecrets;
  }

  credentialsOf(row: ConfigRow): ProviderCredentials {
    return { settings: row.settings, secrets: this.openSecrets(row) };
  }

  /** A new webhook secret (generic signature / Brevo token): returned this once. */
  async rollWebhookSecret(company: CompanyContext, brandId: string): Promise<{ secret: string }> {
    const secret = newWebhookSecret();
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = await this.configRow(client, brandId, true);
      if (!row) throw new ApiError(409, 'email_provider_not_set');
      await client.query('UPDATE email.provider_configs SET webhook_secret_encrypted = $2, updated_by = $3, updated_at = now() WHERE id = $1', [
        row.id,
        this.box.seal(secret, secretContext(company.tenantId, row.id, 'webhook')),
        company.userId,
      ]);
      await this.audit.record(client, { action: 'rotate', record: { type: 'email_provider', id: row.id, label: brand.name }, after: { webhookSigning: 'replaced' } });
    });
    return { secret };
  }

  /**
   * Credential test. Mock: always fine (nothing leaves this computer). Live: a real call only when
   * EMAIL_PROVIDER_LIVE_TESTS=on and never under tests; otherwise "live test switched off".
   */
  async test(company: CompanyContext, brandId: string): Promise<{ ok: boolean; reason: string; channel: ChannelView }> {
    const { row, brand } = await this.database.inTenant(company.tenantId, async (client) => ({ brand: await this.brand(client, company, brandId), row: await this.configRow(client, brandId) }));
    if (!row) throw new ApiError(409, 'email_provider_not_set');
    const reason = await this.runTest(row);
    const ok = reason === 'connected' || reason === 'connected_mock';
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE email.provider_configs SET status = $2, status_reason = $3, last_tested_at = now(), updated_by = $4, updated_at = now() WHERE id = $1`, [
        row.id,
        ok ? 'connected' : reason === 'live_test_off' || reason === LIVE_SENDING_OFF ? 'not_connected' : 'failed',
        ok ? null : reason,
        company.userId,
      ]);
      await this.audit.record(client, { action: 'test', record: { type: 'email_provider', id: row.id, label: brand.name }, after: { provider: row.provider, mode: row.mode, result: reason } });
    });
    return { ok, reason, channel: await this.get(company, brandId) };
  }

  private async runTest(row: ConfigRow): Promise<string> {
    if (row.mode === 'mock') return 'connected_mock';
    // M20-01: no live provider is called while the company's Live sending switch is off.
    if (!(await this.live.allowed(row.tenant_id))) return LIVE_SENDING_OFF;
    const liveTests = process.env.EMAIL_PROVIDER_LIVE_TESTS === 'on' && this.config.nodeEnv !== 'test' && !process.env.VITEST;
    if (!liveTests) return 'live_test_off';
    let credentials: ProviderCredentials;
    try {
      credentials = this.credentialsOf(row);
    } catch {
      return 'secret_unreadable';
    }
    const adapter = adapterFor(row.provider);
    if (adapter.requiredSecrets.some((key) => !credentials.secrets[key])) return 'credentials_missing';
    const spec = adapter.buildTest(credentials, new Date());
    try {
      const answer = spec.kind === 'smtp' ? await this.delivery.smtp(spec, credentials) : await this.delivery.http(spec);
      if (answer.ok) return 'connected';
      return answer.status === 401 || answer.status === 403 ? 'credential_rejected' : 'provider_error';
    } catch (error) {
      this.logger.warn(`${row.provider} test failed (${(error as Error).name})`);
      return 'provider_unreachable';
    }
  }

  // ------------------------------------------------------------ sending domains

  async addDomain(company: CompanyContext, brandId: string, value: unknown): Promise<ChannelView> {
    const domain = normaliseDomain(value);
    if (!domain) throw ApiError.invalidFields([{ field: 'domain', code: 'email_domain_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const taken = await client.query('SELECT 1 FROM email.sending_domains WHERE domain = $1', [domain]);
      if (taken.rowCount) throw new ApiError(409, 'email_domain_taken', [{ field: 'domain', code: 'email_domain_taken' }]);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO email.sending_domains (brand_id, domain, status_changed_at, created_by, updated_by) VALUES ($1, $2, now(), $3, $3) RETURNING id`,
        [brandId, domain, company.userId],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'email_domain', id: rows[0]!.id, label: domain }, after: { domain, brand: brand.name, status: 'pending' } });
    });
    return this.get(company, brandId);
  }

  /** The domain, if this person may see its brand. */
  async domainRow(client: pg.PoolClient, company: CompanyContext, domainId: string, lock = false): Promise<DomainRow> {
    if (!/^[0-9a-f-]{36}$/i.test(domainId)) throw ApiError.notFound();
    const { rows } = await client.query<DomainRow>(`SELECT * FROM email.sending_domains WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [domainId]);
    const row = rows[0];
    if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  async setWarmup(company: CompanyContext, domainId: string, warmup: unknown): Promise<ChannelView> {
    if (typeof warmup !== 'boolean') throw ApiError.invalidFields([{ field: 'warmup', code: 'field_invalid' }]);
    const brandId = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.domainRow(client, company, domainId, true);
      if (row.warmup === warmup) return row.brand_id;
      await client.query('UPDATE email.sending_domains SET warmup = $2, updated_by = $3, updated_at = now() WHERE id = $1', [row.id, warmup, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'email_domain', id: row.id, label: row.domain }, before: { warmup: row.warmup }, after: { warmup } });
      return row.brand_id;
    });
    return this.get(company, brandId);
  }

  /** "Check now": a live DNS lookup of every record. */
  async check(company: CompanyContext, domainId: string): Promise<ChannelView> {
    const row = await this.database.inTenant(company.tenantId, (client) => this.domainRow(client, company, domainId));
    await this.runCheck(company.tenantId, row.id, { id: company.userId });
    return this.get(company, row.brand_id);
  }

  /** Looks the records up, stores the result and the status; audited (by the system when periodic). */
  async runCheck(tenantId: string, domainId: string, by: { id: string } | null, now = new Date()): Promise<void> {
    const { row, config } = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<DomainRow>('SELECT * FROM email.sending_domains WHERE id = $1', [domainId]);
      if (!rows[0]) throw ApiError.notFound();
      return { row: rows[0], config: await this.configRow(client, rows[0].brand_id) };
    });
    const provider = config?.provider ?? 'mock';
    const specs = adapterFor(provider).dnsRecords(row.domain, config?.settings ?? {});
    const resolver = isReservedName(row.domain) ? new MockZoneResolver(this.database, tenantId) : this.resolver;
    const records = await checkRecords(row.domain, specs, resolver);
    const allGood = domainVerified(records);
    const status: DomainRow['status'] = allGood ? 'verified' : row.status === 'verified' || row.status === 'failed' ? 'failed' : 'pending';
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(
        `UPDATE email.sending_domains
            SET records = $2, status = $3, checked_provider = $4, last_checked_at = $5,
                verified_at = CASE WHEN $3 = 'verified' THEN coalesce(verified_at, $5) ELSE verified_at END,
                warmup_started_on = CASE WHEN $3 = 'verified' THEN coalesce(warmup_started_on, $5::date) ELSE warmup_started_on END,
                status_changed_at = CASE WHEN status <> $3 THEN $5 ELSE status_changed_at END,
                updated_by = coalesce($6, updated_by), updated_at = now()
          WHERE id = $1`,
        [row.id, JSON.stringify(records), status, provider, now, by?.id ?? null],
      );
      // A person's check is always logged; the periodic one only when the status changes.
      if (by || status !== row.status) {
        await this.audit.record(client, {
          action: 'check',
          ...(by ? {} : { actor: SYSTEM }),
          record: { type: 'email_domain', id: row.id, label: row.domain },
          before: { status: row.status },
          after: { status, ...Object.fromEntries(records.map((record) => [`${record.kind}:${record.name}`, record.status])) },
        });
      }
    });
  }

  /** Local mode only: writes the domain's records into the mock DNS zone (reserved names only). */
  async publishMockDns(company: CompanyContext, domainId: string): Promise<ChannelView> {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const brandId = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.domainRow(client, company, domainId);
      const config = await this.configRow(client, row.brand_id);
      if (!isReservedName(row.domain) || (config && config.mode !== 'mock')) throw new ApiError(409, 'email_mock_only');
      const specs = adapterFor(config?.provider ?? 'mock').dnsRecords(row.domain, config?.settings ?? {});
      for (const spec of specs.filter((record) => record.required)) {
        await client.query(`INSERT INTO email.mock_dns_records (type, name, value, priority) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [
          spec.type,
          spec.name.toLowerCase(),
          spec.value,
          spec.priority ?? null,
        ]);
      }
      await this.audit.record(client, { action: 'update', record: { type: 'email_domain', id: row.id, label: row.domain }, after: { mockDns: 'published' } });
      return row.brand_id;
    });
    return this.get(company, brandId);
  }
}

/** Answers for reserved names from the company's mock DNS zone. */
export class MockZoneResolver implements DnsResolver {
  constructor(
    private readonly database: Database,
    private readonly tenantId: string,
  ) {}
  private async find(type: string, name: string) {
    const { rows } = await this.database.inTenant(this.tenantId, (client) =>
      client.query<{ value: string; priority: number | null }>('SELECT value, priority FROM email.mock_dns_records WHERE type = $1 AND name = $2', [type, name.toLowerCase()]),
    );
    return rows;
  }
  async txt(name: string) {
    return (await this.find('TXT', name)).map((row) => row.value);
  }
  async cname(name: string) {
    return (await this.find('CNAME', name)).map((row) => row.value);
  }
  async mx(name: string) {
    return (await this.find('MX', name)).map((row) => ({ exchange: row.value, priority: row.priority ?? 10 }));
  }
}

function auditView(row: ConfigRow) {
  return { provider: row.provider, mode: row.mode, ...row.settings, keyEnding: row.secret_last4, perSecond: row.per_second, perDay: row.per_day, ipMode: row.ip_mode, sandbox: row.sandbox };
}
