// M07-09: Settings › Channels for WhatsApp and SMS. Per brand and channel: the sender (SMS sender
// id and India's DLT entity / header ids; WhatsApp display number), a primary provider and an
// optional failover provider (mock, Meta Cloud API, Twilio-style SMS), each with sealed keys (only
// the last 4 characters shown), a connection test and its rates per country and category.
import { webhookToken } from './providers/token-webhook.js';
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { LIVE_OFF, MESSAGING_DELIVERY, type MessagingDelivery } from './delivery.js';
import type { ChannelSender, ProviderInput, RateInput } from './messaging-input.js';
import { adapterFor } from './providers/registry.js';
import type { MessagingAdapter, MessagingChannel, MessagingProvider, ProviderCredentials, ProviderMode, ProviderRole, ProviderSecrets, ProviderSettings, WebhookKeys } from './providers/types.js';
import { MESSAGING_CHANNELS } from './providers/types.js';

export type ConfigRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  channel: MessagingChannel;
  role: ProviderRole;
  provider: MessagingProvider;
  mode: ProviderMode;
  settings: ProviderSettings;
  secrets_encrypted: string | null;
  secret_last4: string | null;
  webhook_secret_encrypted: string | null;
  status: 'not_connected' | 'connected' | 'failed';
  status_reason: string | null;
  last_tested_at: Date | null;
  updated_at: Date;
};

export type RateView = { country: string; category: string; price: string; currency: string };
export type ProviderView = {
  id: string;
  role: ProviderRole;
  provider: MessagingProvider;
  mode: ProviderMode;
  settings: ProviderSettings;
  secretLast4: string | null;
  webhookUrl: string;
  status: ConfigRow['status'];
  statusReason: string | null;
  lastTestedAt: string | null;
  rates: RateView[];
  updatedAt: string;
};
export type ChannelSetupView = { sender: ChannelSender; primary: ProviderView | null; failover: ProviderView | null };
/** `country`: the company's (India set-ups show DLT fields; UAE ones the AD- senders and the local entity). */
export type BrandMessagingView = { brand: { id: string; name: string }; country: string; whatsapp: ChannelSetupView; sms: ChannelSetupView };

export const secretContext = (tenantId: string, configId: string, purpose: 'credentials' | 'webhook') => `${tenantId}/messaging/${configId}/${purpose}`;
export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

@Injectable()
export class MessagingChannelsService {
  readonly box: SecretBox;
  private readonly logger = new Logger('MessagingChannels');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MESSAGING_DELIVERY) private readonly delivery: MessagingDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  // ------------------------------------------------------------ reading

  async list(company: CompanyContext): Promise<BrandMessagingView[]> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY lower(name)`,
        [company.brandIds],
      );
      const out: BrandMessagingView[] = [];
      for (const brand of brands.rows) out.push(await this.viewOf(client, brand));
      return out;
    });
  }

  async get(company: CompanyContext, brandId: string): Promise<BrandMessagingView> {
    return this.database.inTenant(company.tenantId, async (client) => this.viewOf(client, await this.brand(client, company, brandId)));
  }

  /** The brand, if this person may see it (else 404: an Agency member never learns of others). */
  async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw ApiError.notFound();
    if (company.brandIds && !company.brandIds.includes(brandId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async configs(client: pg.PoolClient, brandId: string, channel: MessagingChannel, lock = false): Promise<{ primary: ConfigRow | null; failover: ConfigRow | null }> {
    const { rows } = await client.query<ConfigRow>(`SELECT * FROM messaging.provider_configs WHERE brand_id = $1 AND channel = $2${lock ? ' FOR UPDATE' : ''}`, [brandId, channel]);
    return { primary: rows.find((row) => row.role === 'primary') ?? null, failover: rows.find((row) => row.role === 'failover') ?? null };
  }

  async sender(client: pg.PoolClient, brandId: string, channel: MessagingChannel): Promise<ChannelSender> {
    const { rows } = await client.query<{ sender: ChannelSender }>('SELECT sender FROM messaging.channel_settings WHERE brand_id = $1 AND channel = $2', [brandId, channel]);
    return rows[0]?.sender ?? {};
  }

  async rates(client: pg.PoolClient, configIds: string[]): Promise<Map<string, RateView[]>> {
    const out = new Map<string, RateView[]>();
    if (!configIds.length) return out;
    const { rows } = await client.query<RateView & { config_id: string }>(
      'SELECT config_id, country, category, price::text AS price, currency FROM messaging.provider_rates WHERE config_id = ANY($1::uuid[]) ORDER BY country, category',
      [configIds],
    );
    for (const row of rows) (out.get(row.config_id) ?? out.set(row.config_id, []).get(row.config_id)!).push({ country: row.country, category: row.category, price: row.price, currency: row.currency });
    return out;
  }

  private async viewOf(client: pg.PoolClient, brand: { id: string; name: string }): Promise<BrandMessagingView> {
    const { rows } = await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE brand_id = $1', [brand.id]);
    const rates = await this.rates(client, rows.map((row) => row.id));
    const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
    const view: Partial<BrandMessagingView> = { brand, country };
    for (const channel of MESSAGING_CHANNELS) {
      const find = (role: ProviderRole) => rows.find((row) => row.channel === channel && row.role === role);
      const primary = find('primary');
      const failover = find('failover');
      view[channel] = {
        sender: await this.sender(client, brand.id, channel),
        primary: primary ? this.providerView(primary, rates.get(primary.id) ?? []) : null,
        failover: failover ? this.providerView(failover, rates.get(failover.id) ?? []) : null,
      };
    }
    return view as BrandMessagingView;
  }

  providerView(row: ConfigRow, rates: RateView[]): ProviderView {
    return {
      id: row.id,
      role: row.role,
      provider: row.provider,
      mode: row.mode,
      settings: row.settings,
      secretLast4: row.secret_last4,
      // M20-02: Gupshup and MSG91 do not sign their webhooks: the address carries the connection's token (WD-304).
      webhookUrl: this.tokenWebhookUrl(row),
      status: row.status,
      statusReason: row.status_reason,
      lastTestedAt: row.last_tested_at?.toISOString() ?? null,
      rates,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** The callback address to give the provider (live token providers: with ?token=). */
  tokenWebhookUrl(row: ConfigRow): string {
    if (row.mode !== 'live' || adapterFor(row.channel, row.provider).webhookAuth !== 'token' || !row.webhook_secret_encrypted) return this.webhookUrl(row.id);
    try {
      return `${this.webhookUrl(row.id)}?token=${webhookToken(this.box.open(row.webhook_secret_encrypted, secretContext(row.tenant_id, row.id, 'webhook')))}`;
    } catch {
      return this.webhookUrl(row.id);
    }
  }

  webhookUrl(configId: string): string {
    return `${this.config.apiPublicUrl}/v1/messaging/webhooks/${configId}`;
  }

  // ------------------------------------------------------------ the sender

  async saveSender(company: CompanyContext, brandId: string, channel: MessagingChannel, input: ChannelSender): Promise<BrandMessagingView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      let sender = input;
      const brand = await this.brand(client, company, brandId);
      const before = await this.sender(client, brandId, channel);
      // M07-06: an unchanged local entity keeps its check's answer; a changed one is checked again.
      const entity = sender.localEntity;
      if (entity && before.localEntity && entity.entityName === before.localEntity.entityName && entity.tradeLicence === before.localEntity.tradeLicence) {
        sender = { ...sender, localEntity: before.localEntity };
      }
      // M20-03: a sender name kept with the same type keeps its registration; a new or retyped one starts unregistered.
      if (sender.headers) {
        sender = {
          ...sender,
          headers: sender.headers.map((header) => {
            const old = before.headers?.find((item) => item.name.toUpperCase() === header.name.toUpperCase() && item.type === header.type);
            return old?.registration ? { ...header, registration: old.registration } : header;
          }),
        };
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO messaging.channel_settings (brand_id, channel, sender, created_by, updated_by) VALUES ($1, $2, $3, $4, $4)
         ON CONFLICT (tenant_id, brand_id, channel) DO UPDATE SET sender = EXCLUDED.sender, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
        [brandId, channel, JSON.stringify(sender), company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'messaging_sender', id: rows[0]!.id, label: `${brand.name} · ${channel}` }, before: senderAudit(before), after: senderAudit(sender) });
    });
    return this.get(company, brandId);
  }

  /**
   * M07-06: checks the UAE local entity (trade licence + entity name) of a brand's SMS set-up. On
   * this computer a mock register answers (WD-53): a licence starting "0000" is not found, any
   * other well-formed one is verified. Promotional SMS need a verified entity (Compliance guard).
   */
  async verifyLocalEntity(company: CompanyContext, brandId: string, now = new Date()): Promise<BrandMessagingView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const sender = await this.sender(client, brandId, 'sms');
      if (!sender.localEntity) throw ApiError.invalidFields([{ field: 'localEntity.tradeLicence', code: 'field_required' }]);
      const status = sender.localEntity.tradeLicence.startsWith('0000') ? 'failed' : 'verified';
      const next = { ...sender, localEntity: { ...sender.localEntity, status, checkedAt: now.toISOString() } } as ChannelSender;
      const { rows } = await client.query<{ id: string }>(
        `UPDATE messaging.channel_settings SET sender = $3, updated_by = $4, updated_at = now() WHERE brand_id = $1 AND channel = $2 RETURNING id`,
        [brandId, 'sms', JSON.stringify(next), company.userId],
      );
      await this.audit.record(client, {
        action: 'test',
        record: { type: 'messaging_sender', id: rows[0]!.id, label: `${brand.name} · sms` },
        before: { localEntity: sender.localEntity.status },
        after: { localEntity: status, tradeLicence: sender.localEntity.tradeLicence, entityName: sender.localEntity.entityName, register: 'mock' },
      });
    });
    return this.get(company, brandId);
  }

  /**
   * M20-03: a sender ID's registration. "register" files it (pending); "approved" / "rejected" record
   * the answer — on this computer the practice register gives it (any name), live it is what the
   * provider / TRA answered, recorded by a person (WD-305). Audited (sender_id).
   */
  async senderRegistration(company: CompanyContext, brandId: string, body: unknown, practice: boolean, now = new Date()): Promise<BrandMessagingView> {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const action = input.action;
    if (action !== 'register' && action !== 'approved' && action !== 'rejected') throw ApiError.invalidFields([{ field: 'action', code: action === undefined ? 'field_required' : 'invalid_choice' }]);
    const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 300) : null;
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const sender = await this.sender(client, brandId, 'sms');
      const header = sender.headers?.find((item) => item.name.toUpperCase() === name.toUpperCase());
      if (!header) throw ApiError.invalidFields([{ field: 'name', code: name ? 'invalid_choice' : 'field_required' }]);
      if (action !== 'register' && header.registration?.status !== 'pending') throw new ApiError(409, 'sms_sender_not_pending');
      const registration = { status: action === 'register' ? 'pending' : action, changedAt: now.toISOString(), reason: action === 'rejected' ? (reason ?? 'rejected') : null, source: practice ? 'practice' : 'manual' } as const;
      const next = { ...sender, headers: sender.headers!.map((item) => (item === header ? { ...item, registration } : item)) };
      const { rows } = await client.query<{ id: string }>(`UPDATE messaging.channel_settings SET sender = $3, updated_by = $4, updated_at = now() WHERE brand_id = $1 AND channel = $2 RETURNING id`, [brandId, 'sms', JSON.stringify(next), company.userId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'sender_id', id: rows[0]!.id, label: `${brand.name} · ${header.name}` },
        before: { registration: header.registration?.status ?? 'not_registered' },
        after: { registration: registration.status, reason: registration.reason, source: registration.source },
      });
    });
    return this.get(company, brandId);
  }

  // ------------------------------------------------------------ providers

  /**
   * Saves the primary or failover provider of a channel. Secrets are sealed and never returned; a
   * saved secret never moves to another provider or mode (typed again). Any change needs a new test.
   */
  async saveProvider(company: CompanyContext, brandId: string, channel: MessagingChannel, role: ProviderRole, input: ProviderInput): Promise<BrandMessagingView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const existing = await this.configs(client, brandId, channel, true);
      if (role === 'failover' && !existing.primary) throw new ApiError(409, 'messaging_failover_needs_primary');
      let current = existing[role];
      const created = !current;
      if (!current) {
        const inserted = await client.query<ConfigRow>(
          `INSERT INTO messaging.provider_configs (brand_id, channel, role, provider, mode, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
          [brandId, channel, role, input.provider, input.mode, company.userId],
        );
        current = inserted.rows[0]!;
      }
      const adapter = adapterFor(channel, input.provider);
      const moves = current.provider !== input.provider || current.mode !== input.mode;
      let secrets: ProviderSecrets | null = null;
      if (input.secrets !== undefined) secrets = input.secrets;
      else if (!moves && current.secrets_encrypted) secrets = this.openSecrets(current);
      if (input.mode === 'live') {
        const missing = adapter.requiredSecrets.filter((key) => !secrets?.[key]);
        if (missing.length) throw new ApiError(422, 'credential_required', missing.map((key) => ({ field: `secrets.${key}`, code: 'credential_required' as const })));
      }
      const hasSecrets = secrets !== null && Object.keys(secrets).length > 0;
      const sealed = hasSecrets ? this.box.seal(JSON.stringify(secrets), secretContext(company.tenantId, current.id, 'credentials')) : null;
      const main = adapter.mainSecret && secrets?.[adapter.mainSecret] ? lastFour(secrets[adapter.mainSecret]!) : hasSecrets ? lastFour(Object.values(secrets!)[0]!) : null;
      const webhookSecret = current.webhook_secret_encrypted ?? this.box.seal(newWebhookSecret(), secretContext(company.tenantId, current.id, 'webhook'));
      const changed = moves || input.secrets !== undefined || JSON.stringify(input.settings) !== JSON.stringify(current.settings);
      await client.query(
        `UPDATE messaging.provider_configs
            SET provider = $2, mode = $3, settings = $4, secrets_encrypted = $5, secret_last4 = $6, webhook_secret_encrypted = $7,
                status = CASE WHEN $8 THEN 'not_connected' ELSE status END,
                status_reason = CASE WHEN $8 THEN NULL ELSE status_reason END,
                updated_by = $9, updated_at = now()
          WHERE id = $1`,
        [current.id, input.provider, input.mode, JSON.stringify(input.settings), sealed, main, webhookSecret, changed || created, company.userId],
      );
      // CW-8 (WD-59 note): the rates are kept when the provider changes (switching to try a provider
      // and back must not lose the prices); the page asks to check them, and the audit says so.
      await this.audit.record(client, {
        action: created ? 'create' : 'update',
        record: { type: 'messaging_provider', id: current.id, label: `${brand.name} · ${channel} · ${role}` },
        before: created ? null : { provider: current.provider, mode: current.mode, ...flat(current.settings), keyEnding: current.secret_last4 },
        after: { provider: input.provider, mode: input.mode, ...flat(input.settings), keyEnding: main, ...(current.provider !== input.provider && !created ? { ratesKept: true } : {}) },
      });
    });
    return this.get(company, brandId);
  }

  /** Removes the failover provider (or the primary when there is no failover). */
  async removeProvider(company: CompanyContext, brandId: string, channel: MessagingChannel, role: ProviderRole): Promise<BrandMessagingView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const existing = await this.configs(client, brandId, channel, true);
      const row = existing[role];
      if (!row) throw ApiError.notFound();
      if (role === 'primary' && existing.failover) throw new ApiError(409, 'messaging_failover_needs_primary');
      // Messages keep their history (config_id set to null; provider name kept).
      await client.query('DELETE FROM messaging.provider_configs WHERE id = $1', [row.id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'messaging_provider', id: row.id, label: `${brand.name} · ${channel} · ${role}` }, before: { provider: row.provider, mode: row.mode, keyEnding: row.secret_last4 } });
    });
    return this.get(company, brandId);
  }

  async saveRates(company: CompanyContext, brandId: string, channel: MessagingChannel, role: ProviderRole, rates: RateInput[]): Promise<BrandMessagingView> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = (await this.configs(client, brandId, channel, true))[role];
      if (!row) throw new ApiError(409, 'messaging_provider_not_set');
      const before = (await this.rates(client, [row.id])).get(row.id) ?? [];
      await client.query('DELETE FROM messaging.provider_rates WHERE config_id = $1', [row.id]);
      for (const rate of rates) {
        await client.query('INSERT INTO messaging.provider_rates (config_id, country, category, price, currency) VALUES ($1, $2, $3, $4::numeric, $5)', [row.id, rate.country, rate.category, rate.price, rate.currency]);
      }
      const text = (list: { country: string; category: string; price: string; currency: string }[]) =>
        Object.fromEntries(list.map((rate) => [`${rate.country}:${rate.category}`, `${rate.price} ${rate.currency}`]));
      await this.audit.record(client, { action: 'update', record: { type: 'messaging_provider', id: row.id, label: `${brand.name} · ${channel} · ${role}` }, before: { rates: Object.keys(before).length ? JSON.stringify(text(before)) : null }, after: { rates: JSON.stringify(text(rates)) } });
    });
    return this.get(company, brandId);
  }

  /** The rate for a message (decimal text), or null when none is set. */
  async rateFor(client: pg.PoolClient, configId: string, country: string, category: string): Promise<{ price: string; currency: string } | null> {
    const { rows } = await client.query<{ price: string; currency: string }>(
      'SELECT price::text AS price, currency FROM messaging.provider_rates WHERE config_id = $1 AND country = $2 AND category = $3',
      [configId, country, category],
    );
    return rows[0] ?? null;
  }

  // ------------------------------------------------------------ keys and the connection test

  openSecrets(row: Pick<ConfigRow, 'secrets_encrypted' | 'tenant_id' | 'id'>): ProviderSecrets {
    if (!row.secrets_encrypted) return {};
    return JSON.parse(this.box.open(row.secrets_encrypted, secretContext(row.tenant_id, row.id, 'credentials'))) as ProviderSecrets;
  }

  credentialsOf(row: ConfigRow): ProviderCredentials {
    return { settings: row.settings, secrets: this.openSecrets(row) };
  }

  keysOf(row: ConfigRow): WebhookKeys {
    const secrets = this.openSecrets(row);
    return {
      sharedSecret: row.webhook_secret_encrypted ? this.box.open(row.webhook_secret_encrypted, secretContext(row.tenant_id, row.id, 'webhook')) : null,
      appSecret: secrets.appSecret ?? null,
      authToken: secrets.authToken ?? null,
      verifyToken: secrets.verifyToken ?? null,
    };
  }

  /** The adapter a config uses: in mock mode the channel's mock, whatever provider is named. */
  adapterOf(row: Pick<ConfigRow, 'channel' | 'provider' | 'mode'>): MessagingAdapter {
    return adapterFor(row.channel, row.mode === 'mock' ? 'mock' : row.provider);
  }

  /**
   * Connection test. Mock: always fine. Live: a real call only when MESSAGING_PROVIDER_LIVE=on and
   * never under tests; otherwise "live test switched off" and nothing leaves this computer.
   */
  async test(company: CompanyContext, brandId: string, channel: MessagingChannel, role: ProviderRole): Promise<{ ok: boolean; reason: string; channel: BrandMessagingView }> {
    const { row, brand } = await this.database.inTenant(company.tenantId, async (client) => ({ brand: await this.brand(client, company, brandId), row: (await this.configs(client, brandId, channel))[role] }));
    if (!row) throw new ApiError(409, 'messaging_provider_not_set');
    const reason = await this.runTest(row);
    const ok = reason === 'connected' || reason === 'connected_mock';
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE messaging.provider_configs SET status = $2, status_reason = $3, last_tested_at = now(), updated_by = $4, updated_at = now() WHERE id = $1`, [
        row.id,
        ok ? 'connected' : reason === 'live_test_off' || reason === LIVE_SENDING_OFF ? 'not_connected' : 'failed',
        ok ? null : reason,
        company.userId,
      ]);
      await this.audit.record(client, { action: 'test', record: { type: 'messaging_provider', id: row.id, label: `${brand.name} · ${channel} · ${role}` }, after: { provider: row.provider, mode: row.mode, result: reason } });
    });
    return { ok, reason, channel: await this.get(company, brandId) };
  }

  private async runTest(row: ConfigRow): Promise<string> {
    if (row.mode === 'mock') return 'connected_mock';
    // M20-01: no live provider is called while the company's Live sending switch is off.
    if (!(await this.live.allowed(row.tenant_id))) return LIVE_SENDING_OFF;
    if (!this.delivery.liveAllowed()) return 'live_test_off';
    let credentials: ProviderCredentials;
    try {
      credentials = this.credentialsOf(row);
    } catch {
      return 'secret_unreadable';
    }
    const adapter = adapterFor(row.channel, row.provider);
    if (adapter.requiredSecrets.some((key) => !credentials.secrets[key])) return 'credentials_missing';
    try {
      const answer = await this.delivery.live(adapter.buildTest(credentials));
      if (answer === LIVE_OFF) return 'live_test_off';
      if (answer.status >= 200 && answer.status < 300) return 'connected';
      return answer.status === 401 || answer.status === 403 ? 'credential_rejected' : 'provider_error';
    } catch (error) {
      this.logger.warn(`${row.provider} test failed (${(error as Error).name})`);
      return 'provider_unreachable';
    }
  }
}

/** A sender as flat audit values (headers and the local entity as one line each). */
function senderAudit(sender: ChannelSender): Record<string, string | null> {
  const { headers, localEntity, ...rest } = sender;
  return {
    ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, value ?? null])),
    ...(headers ? { headers: headers.map((header) => `${header.name}:${header.type}${header.dltHeaderId ? `:${header.dltHeaderId}` : ''}${header.registration ? `:${header.registration.status}` : ''}`).join(', ') } : {}),
    ...(localEntity ? { localEntity: `${localEntity.entityName} · ${localEntity.tradeLicence} · ${localEntity.status}` } : {}),
  };
}

/** Settings as flat audit values. */
function flat(settings: ProviderSettings): Record<string, string | boolean> {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as Record<string, string | boolean>;
}
