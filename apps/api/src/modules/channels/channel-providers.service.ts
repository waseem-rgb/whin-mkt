// M20-05: Settings › Channels › RCS (and later Voice, Direct mail): per brand the provider (or the
// practice one), its settings, its sealed key (only the last 4 characters come back), the webhook
// address with its sealed secret, and a connection test. channels:view reads; integrations:manage
// changes and tests; every change and test is audited (channel_provider).
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { lastFour, SecretBox } from '../integrations/secret-box.js';
import { mocksAllowed } from '../../mocks.js';
import { LiveSendingService } from './live-sending.service.js';
import { liveCallsAllowed, OTHER_CHANNELS, type OtherChannel, type ProviderSpec, specOf, specsView } from './channel-adapters.js';

export type ProviderRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  channel: OtherChannel;
  provider: string;
  mode: 'mock' | 'live';
  settings: Record<string, string>;
  key_encrypted: string | null;
  key_last4: string | null;
  webhook_secret_encrypted: string;
  status: 'not_tested' | 'connected' | 'failed';
  tested_at: Date | null;
  test_code: string | null;
  updated_at: Date;
};

export type ProviderView = {
  id: string;
  provider: string;
  practice: boolean;
  mode: 'mock' | 'live';
  settings: Record<string, string>;
  keyEnding: string | null;
  status: ProviderRow['status'];
  testedAt: string | null;
  testCode: string | null;
  webhookUrl: string;
  updatedAt: string;
};

/** A provider's own test (the channel service gives it: practice answers here; live asks the provider). */
export type ProviderTester = (row: ProviderRow, key: string | null, now: Date) => Promise<string | null>;

export function channelOf(value: string): OtherChannel {
  if (!(OTHER_CHANNELS as readonly string[]).includes(value)) throw ApiError.notFound();
  return value as OtherChannel;
}

@Injectable()
export class ChannelProvidersService {
  private readonly box: SecretBox;
  private readonly testers = new Map<string, ProviderTester>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {
    this.box = new SecretBox(config.integrationsKey);
  }

  /** Each live provider registers how its keys are tested (the practice ones need none). */
  registerTester(channel: OtherChannel, provider: string, tester: ProviderTester): void {
    this.testers.set(`${channel}:${provider}`, tester);
  }

  private context(row: Pick<ProviderRow, 'tenant_id' | 'id'>, what: 'key' | 'webhook'): string {
    return `${row.tenant_id}/channels/${row.id}/${what}`;
  }

  keyOf(row: ProviderRow): string | null {
    return row.key_encrypted ? this.box.open(row.key_encrypted, this.context(row, 'key')) : null;
  }

  webhookSecretOf(row: ProviderRow): string {
    return this.box.open(row.webhook_secret_encrypted, this.context(row, 'webhook'));
  }

  webhookUrl(id: string): string {
    return `${this.config.apiPublicUrl}/v1/channels/webhooks/${id}`;
  }

  view(row: ProviderRow): ProviderView {
    const spec = specOf(row.channel, row.provider);
    return {
      id: row.id,
      provider: row.provider,
      practice: spec?.practice ?? false,
      mode: row.mode,
      settings: row.settings,
      keyEnding: row.key_last4,
      status: row.status,
      testedAt: row.tested_at?.toISOString() ?? null,
      testCode: row.test_code,
      webhookUrl: this.webhookUrl(row.id),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async row(client: pg.PoolClient, brandId: string, channel: OtherChannel): Promise<ProviderRow | null> {
    return (await client.query<ProviderRow>('SELECT * FROM channels.providers WHERE brand_id = $1 AND channel = $2', [brandId, channel])).rows[0] ?? null;
  }

  async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw ApiError.notFound();
    if (company.brandIds && !company.brandIds.includes(brandId)) throw ApiError.notFound();
    const found = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rows[0];
    if (!found) throw ApiError.notFound();
    return found;
  }

  /** GET /v1/channels/:channel/setup: every brand the person may see, with its set-up. */
  async list(company: CompanyContext, channel: OtherChannel) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY name`, [company.brandIds])).rows;
      const rows = (await client.query<ProviderRow>('SELECT * FROM channels.providers WHERE channel = $1', [channel])).rows;
      return {
        items: brands.map((brand) => {
          const row = rows.find((item) => item.brand_id === brand.id);
          return { brand, setup: row ? this.view(row) : null };
        }),
        providers: specsView(channel).filter((spec) => !spec.practice || mocksAllowed(this.config)),
        liveCallsAllowed: liveCallsAllowed(),
        canManage: can(company, 'integrations:manage'),
      };
    });
  }

  /** PUT /v1/channels/:channel/setup/:brandId { provider, mode, settings, key? }. A key is replaced only when one is typed. */
  async save(company: CompanyContext, channel: OtherChannel, brandId: string, body: unknown) {
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['provider', 'mode', 'settings', 'key']);
    const problems: FieldProblem[] = [];
    const spec: ProviderSpec | null = typeof input.provider === 'string' ? specOf(channel, input.provider) : null;
    if (!spec) throw ApiError.invalidFields([{ field: 'provider', code: 'invalid_choice' }]);
    const mode = input.mode ?? 'mock';
    if (mode !== 'mock' && mode !== 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
    if (spec.practice && mode === 'live') problems.push({ field: 'mode', code: 'invalid_choice' });
    // Real production (not a pilot site): the practice provider is not offered.
    if (spec.practice && !mocksAllowed(this.config)) problems.push({ field: 'provider', code: 'invalid_choice' });
    const given = (input.settings && typeof input.settings === 'object' ? input.settings : {}) as Record<string, unknown>;
    const settings: Record<string, string> = {};
    for (const name of Object.keys(given)) if (!spec.settings.some((item) => item.name === name)) problems.push({ field: `settings.${name}`, code: 'field_invalid' });
    for (const item of spec.settings) {
      const value = typeof given[item.name] === 'string' ? (given[item.name] as string).trim() : '';
      if (!value) {
        if (item.required) problems.push({ field: `settings.${item.name}`, code: 'field_required' });
        continue;
      }
      if (value.length > item.max || !item.pattern.test(value)) problems.push({ field: `settings.${item.name}`, code: 'field_invalid' });
      else settings[item.name] = value;
    }
    const key = typeof input.key === 'string' && input.key.trim() ? input.key.trim() : null;
    if (key && (!spec.key || key.length > 8000 || !spec.key.check(key))) problems.push({ field: 'key', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const before = await this.row(client, brand.id, channel);
      const sameProvider = before?.provider === spec.id;
      if (spec.key && !key && !(sameProvider && before?.key_encrypted)) throw ApiError.invalidFields([{ field: 'key', code: 'field_required' }]);
      let row: ProviderRow;
      if (!before) {
        const inserted = (
          await client.query<ProviderRow>(
            `INSERT INTO channels.providers (brand_id, channel, provider, mode, settings, webhook_secret_encrypted, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, 'pending', $6, $6) RETURNING *`,
            [brand.id, channel, spec.id, mode, JSON.stringify(settings), company.userId],
          )
        ).rows[0]!;
        const secret = randomBytes(24).toString('base64url');
        row = (await client.query<ProviderRow>('UPDATE channels.providers SET webhook_secret_encrypted = $2 WHERE id = $1 RETURNING *', [inserted.id, this.box.seal(secret, this.context(inserted, 'webhook'))])).rows[0]!;
      } else row = before;
      const keepKey = sameProvider && !key;
      row = (
        await client.query<ProviderRow>(
          `UPDATE channels.providers SET provider = $2, mode = $3, settings = $4,
             key_encrypted = CASE WHEN $5 THEN key_encrypted ELSE $6 END, key_last4 = CASE WHEN $5 THEN key_last4 ELSE $7 END,
             status = CASE WHEN $8 THEN status ELSE 'not_tested' END, test_code = CASE WHEN $8 THEN test_code ELSE NULL END,
             updated_by = $9, updated_at = now() WHERE id = $1 RETURNING *`,
          [row.id, spec.id, mode, JSON.stringify(settings), keepKey, key ? this.box.seal(key, this.context(row, 'key')) : null, key ? lastFour(key.replace(/\s+/g, '')) : null, keepKey && before?.mode === mode, company.userId],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'channel_provider', id: row.id, label: `${brand.name} · ${channel}` },
        before: before ? { provider: before.provider, mode: before.mode, ...before.settings, keyEnding: before.key_last4 } : null,
        after: { provider: row.provider, mode: row.mode, ...row.settings, keyEnding: row.key_last4 },
      });
      return this.view(row);
    });
  }

  /** POST …/:brandId/test: practice answers here; live (switches on) asks the provider. Audited. */
  async test(company: CompanyContext, channel: OtherChannel, brandId: string, now = new Date()) {
    if (!can(company, 'integrations:manage')) throw ApiError.forbidden();
    const { brand, row } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.brand(client, company, brandId);
      return { brand: found, row: await this.row(client, found.id, channel) };
    });
    if (!row) throw new ApiError(409, 'channel_not_set_up');
    let code: string | null = null;
    const spec = specOf(channel, row.provider);
    if (!spec) code = 'provider_unknown';
    else if (row.mode === 'live') {
      if (!(await this.live.allowed(company.tenantId))) code = 'live_sending_off';
      else if (!liveCallsAllowed()) code = 'live_calls_off';
      else {
        const tester = this.testers.get(`${channel}:${row.provider}`);
        code = tester ? await tester(row, this.keyOf(row), now) : 'provider_not_built';
      }
    } else if (spec.key && !row.key_encrypted) code = 'key_missing';
    const updated = await this.database.inTenant(company.tenantId, async (client) => {
      const saved = (await client.query<ProviderRow>(`UPDATE channels.providers SET status = $2, tested_at = $3, test_code = $4 WHERE id = $1 RETURNING *`, [row.id, code ? 'failed' : 'connected', now, code])).rows[0]!;
      await this.audit.record(client, { action: 'test', record: { type: 'channel_provider', id: row.id, label: `${brand.name} · ${channel}` }, after: { provider: row.provider, mode: row.mode, ok: !code, code } });
      return saved;
    });
    return this.view(updated);
  }
}
