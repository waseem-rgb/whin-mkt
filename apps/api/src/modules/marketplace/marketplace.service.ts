// M22-10: the marketplace. One list of every connector (from the hub's catalogue) and every partner
// app, with what each reads and writes, where it processes data and whether it is installed. A
// partner app declares the API scopes it needs; installing it needs the installer's consent to
// exactly those scopes and makes a scoped API key for the app (shown once); uninstalling revokes it.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { providerOf } from '../integrations/hub/catalogue.js';
import { HubService } from '../integrations/hub/hub.service.js';
import { type ApiKeyView, type ApiScope, ApiKeysService, scopesFor } from '../open-api/api-keys.service.js';
import { processingAllowed, regionSettings } from '../tenant/data-region.js';
import { type PartnerApp, PARTNER_APPS, partnerApp } from './partner-apps.js';

export type MarketplaceStatus = 'installed' | 'available' | 'coming_soon';
export type MarketplaceItem = {
  kind: 'connector' | 'app';
  id: string;
  name: string;
  category: string;
  publisher: string;
  /** Connectors: the objects it brings in (reads) and sends out (writes). Apps: their API scopes. */
  reads: string[];
  writes: string[];
  location: string;
  status: MarketplaceStatus;
  /** Apps: the scopes it asks for (consented on install). */
  scopes: ApiScope[];
  installedAt: string | null;
  installedBy: string | null;
};

type InstallRow = { id: string; app_id: string; api_key_id: string; scopes: ApiScope[]; installed_by_name: string; installed_at: Date };

@Injectable()
export class MarketplaceService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HubService) private readonly hub: HubService,
    @Inject(ApiKeysService) private readonly keys: ApiKeysService,
  ) {}

  async list(company: CompanyContext): Promise<{ items: MarketplaceItem[] }> {
    const connectors = (await this.hub.list(company)).items;
    const installs = await this.database.inTenant(company.tenantId, async (client) => (await client.query<InstallRow>('SELECT * FROM integrations.marketplace_installs WHERE uninstalled_at IS NULL')).rows);
    const items: MarketplaceItem[] = [
      ...connectors.map((connector) => {
        const provider = providerOf(connector.provider)!;
        return {
          kind: 'connector' as const,
          id: provider.id,
          name: provider.name,
          category: provider.category,
          publisher: 'WHIN-MKT',
          reads: provider.objects.filter((object) => object.direction === 'in').map((object) => object.key),
          writes: provider.objects.filter((object) => object.direction === 'out').map((object) => object.key),
          location: provider.location,
          status: (connector.status === 'connected' ? 'installed' : provider.ready ? 'available' : 'coming_soon') as MarketplaceStatus,
          scopes: [],
          installedAt: connector.connectedAt,
          installedBy: null,
        };
      }),
      ...PARTNER_APPS.map((app) => {
        const install = installs.find((row) => row.app_id === app.id);
        return {
          kind: 'app' as const,
          id: app.id,
          name: app.name,
          category: app.category,
          publisher: app.publisher,
          reads: app.scopes.filter((scope) => scope.endsWith(':read')),
          writes: app.scopes.filter((scope) => scope.endsWith(':write')),
          location: app.location,
          status: (install ? 'installed' : app.ready ? 'available' : 'coming_soon') as MarketplaceStatus,
          scopes: [...app.scopes],
          installedAt: install?.installed_at.toISOString() ?? null,
          installedBy: install?.installed_by_name ?? null,
        };
      }),
    ];
    return { items };
  }

  /** POST { consent: [scopes] }: exactly the app's scopes, all within the installer's role. */
  async install(company: CompanyContext, appId: string, body: unknown): Promise<{ key: string; apiKey: ApiKeyView; item: MarketplaceItem }> {
    const app = this.app(appId);
    if (!app.ready) throw new ApiError(409, 'marketplace_app_not_ready');
    const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const consent = Array.isArray(input.consent) ? [...new Set(input.consent)] : [];
    const agreed = consent.length === app.scopes.length && app.scopes.every((scope) => consent.includes(scope));
    if (!agreed) throw ApiError.invalidFields([{ field: 'consent', code: 'field_required' }]);
    const allowed = scopesFor(company.permissions);
    if (!app.scopes.every((scope) => allowed.includes(scope))) throw new ApiError(403, 'api_scope_not_allowed');
    const made = await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('marketplace:' || $1))`, [app.id]);
      if ((await client.query('SELECT 1 FROM integrations.marketplace_installs WHERE app_id = $1 AND uninstalled_at IS NULL', [app.id])).rowCount) throw new ApiError(409, 'marketplace_app_installed');
      // The app processes the company's data where its publisher runs it: the data region rule (M19-07) applies.
      if (!processingAllowed(app.location, await regionSettings(client, company.tenantId))) throw new ApiError(409, 'marketplace_region_not_allowed');
      const key = await this.keys.insert(client, company, { name: `${app.name} (app)`.slice(0, 80), scopes: [...app.scopes], days: 365, perMinute: 120 });
      const install = (await client.query<{ id: string }>(
        `INSERT INTO integrations.marketplace_installs (app_id, api_key_id, scopes, installed_by, installed_by_name) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [app.id, key.item.id, app.scopes, company.userId, company.userName.slice(0, 200)],
      )).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'marketplace_app', id: install.id, label: app.name }, after: { app: app.id, scopes: app.scopes.join(', '), apiKey: key.item.prefix } });
      return key;
    });
    const item = (await this.list(company)).items.find((one) => one.kind === 'app' && one.id === app.id)!;
    return { key: made.key, apiKey: made.item, item };
  }

  async uninstall(company: CompanyContext, appId: string): Promise<{ item: MarketplaceItem }> {
    const app = this.app(appId);
    await this.database.inTenant(company.tenantId, async (client) => {
      const install = (await client.query<InstallRow>('SELECT * FROM integrations.marketplace_installs WHERE app_id = $1 AND uninstalled_at IS NULL FOR UPDATE', [app.id])).rows[0];
      if (!install) throw new ApiError(409, 'marketplace_app_not_installed');
      const key = (await client.query<{ revoked_at: Date | null }>('SELECT revoked_at FROM integrations.api_keys WHERE id = $1', [install.api_key_id])).rows[0];
      if (key && !key.revoked_at) await this.keys.revokeIn(client, company, install.api_key_id);
      await client.query('UPDATE integrations.marketplace_installs SET uninstalled_at = now(), uninstalled_by_name = $2 WHERE id = $1', [install.id, company.userName.slice(0, 200)]);
      await this.audit.record(client, { action: 'delete', record: { type: 'marketplace_app', id: install.id, label: app.name }, before: { status: 'installed' }, after: { status: 'uninstalled', apiKey: 'revoked' } });
    });
    return { item: (await this.list(company)).items.find((one) => one.kind === 'app' && one.id === app.id)! };
  }

  private app(id: string): PartnerApp {
    const app = partnerApp(id);
    if (!app) throw ApiError.notFound();
    return app;
  }
}
