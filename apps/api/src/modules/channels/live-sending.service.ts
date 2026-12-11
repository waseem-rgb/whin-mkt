// M20-01: the company's Live sending switch (WD-300). Off by default; only an Owner turns it on
// (channels:live) after typing the company name; a pilot (test) site refuses it. While it is off no
// live provider of any channel is called: every live send path asks `allowed(tenantId)` first and
// records the message as not sent with "live_sending_off". Practice (mock) providers are not affected.
// The answer is kept in memory for a few seconds per company (sends ask it per message); a change
// on this process clears it at once, other processes see it within CACHE_MS.
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';

export const LIVE_SENDING_OFF = 'live_sending_off' as const;
const CACHE_MS = 5_000;

export type LiveSendingView = {
  liveSending: boolean;
  changedBy: string | null;
  changedAt: string | null;
  /** A pilot (test) site: the switch stays off. */
  pilot: boolean;
  canChange: boolean;
};

@Injectable()
export class LiveSendingService {
  private readonly cache = new Map<string, { on: boolean; at: number }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Whether real providers may be called for this company now (never on a pilot site). */
  async allowed(tenantId: string): Promise<boolean> {
    if (this.config.pilotMode) return false;
    const cached = this.cache.get(tenantId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.on;
    const on = await this.database.inTenant(tenantId, async (client) => (await client.query<{ live_sending: boolean }>('SELECT live_sending FROM channels.company_settings')).rows[0]?.live_sending ?? false);
    this.cache.set(tenantId, { on, at: Date.now() });
    return on;
  }

  async view(company: CompanyContext): Promise<LiveSendingView> {
    const row = await this.database.inTenant(company.tenantId, async (client) =>
      (await client.query<{ live_sending: boolean; live_changed_by_name: string | null; live_changed_at: Date | null }>('SELECT live_sending, live_changed_by_name, live_changed_at FROM channels.company_settings')).rows[0],
    );
    return {
      liveSending: !this.config.pilotMode && (row?.live_sending ?? false),
      changedBy: row?.live_changed_by_name ?? null,
      changedAt: row?.live_changed_at?.toISOString() ?? null,
      pilot: this.config.pilotMode,
      canChange: company.permissions.includes('channels:live') && !this.config.pilotMode,
    };
  }

  /** PUT /v1/sending/live { on: boolean, confirm?: company name (to switch on) }. */
  async set(company: CompanyContext, body: unknown): Promise<LiveSendingView> {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    if (typeof input.on !== 'boolean') throw ApiError.invalidFields([{ field: 'on', code: 'field_required' }]);
    if (input.on && this.config.pilotMode) throw new ApiError(409, 'sending_live_pilot');
    await this.database.inTenant(company.tenantId, async (client) => {
      const names = (await client.query<{ legal_name: string; display_name: string | null }>(`SELECT legal_name, display_name FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
      if (input.on) {
        const typed = typeof input.confirm === 'string' ? input.confirm.trim().toLowerCase() : '';
        const accepted = [names.legal_name, names.display_name].filter((name): name is string => Boolean(name)).map((name) => name.trim().toLowerCase());
        if (!typed || !accepted.includes(typed)) throw new ApiError(422, 'sending_live_confirm_mismatch', [{ field: 'confirm', code: 'sending_live_confirm_mismatch' }]);
      }
      const before = (await client.query<{ live_sending: boolean }>('SELECT live_sending FROM channels.company_settings FOR UPDATE')).rows[0]?.live_sending ?? false;
      await client.query(
        `INSERT INTO channels.company_settings (live_sending, live_changed_by, live_changed_by_name, live_changed_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (tenant_id) DO UPDATE SET live_sending = EXCLUDED.live_sending, live_changed_by = EXCLUDED.live_changed_by,
           live_changed_by_name = EXCLUDED.live_changed_by_name, live_changed_at = EXCLUDED.live_changed_at, updated_at = now()`,
        [input.on, company.userId, company.userName],
      );
      if (before !== input.on) {
        await this.audit.record(client, { action: 'update', record: { type: 'live_sending', id: null, label: names.display_name ?? names.legal_name }, before: { liveSending: before }, after: { liveSending: input.on } });
      }
    });
    this.cache.delete(company.tenantId);
    return this.view(company);
  }

  /** Tests: forget what was read. */
  forget(): void {
    this.cache.clear();
  }
}
