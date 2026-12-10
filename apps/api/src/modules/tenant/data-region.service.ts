import { Inject, Injectable } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { Database } from '../../database/database.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import {
  AVAILABLE_REGIONS,
  DATA_REGIONS,
  type DataRegion,
  emailProviderLocation,
  isDataRegion,
  messagingProviderLocation,
  type ProcessingLocation,
  processingAllowed,
  regionSettings,
} from './data-region.js';

export type ProviderLocation = {
  id: string;
  channel: 'email' | 'whatsapp' | 'sms';
  brandId: string;
  brandName: string;
  provider: string;
  role: 'primary' | 'failover';
  mode: 'mock' | 'live';
  location: ProcessingLocation;
  allowed: boolean;
};

export type DataRegionView = {
  dataRegion: DataRegion;
  regions: { id: DataRegion; available: boolean }[];
  outsideRegionAllowed: boolean;
  providers: ProviderLocation[];
};

/**
 * M19-07: Settings → Data region. The company's data region (India; UAE, EU and US coming), whether
 * its email and messaging providers may process data outside it, and where each provider it set up
 * processes data. AI is the platform's (WD-228) and is not listed here.
 */
@Injectable()
export class DataRegionService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async view(company: CompanyContext): Promise<DataRegionView> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await regionSettings(client, company.tenantId);
      const email = await client.query<{ id: string; brand_id: string; brand_name: string; provider: string; mode: 'mock' | 'live'; settings: Record<string, unknown> }>(
        `SELECT c.id, c.brand_id, b.name AS brand_name, c.provider, c.mode, c.settings FROM email.provider_configs c JOIN tenant.brands b ON b.id = c.brand_id ORDER BY b.name, c.id`,
      );
      const messaging = await client.query<{ id: string; brand_id: string; brand_name: string; channel: 'whatsapp' | 'sms'; role: 'primary' | 'failover'; provider: string; mode: 'mock' | 'live' }>(
        `SELECT c.id, c.brand_id, b.name AS brand_name, c.channel, c.role, c.provider, c.mode FROM messaging.provider_configs c JOIN tenant.brands b ON b.id = c.brand_id
          ORDER BY b.name, c.channel, c.role`,
      );
      const visible = (brandId: string) => company.brandIds === null || company.brandIds.includes(brandId);
      const providers: ProviderLocation[] = [
        ...email.rows.map((row) => {
          const location = emailProviderLocation(row.provider, row.mode, row.settings ?? {});
          return { id: row.id, channel: 'email' as const, brandId: row.brand_id, brandName: row.brand_name, provider: row.provider, role: 'primary' as const, mode: row.mode, location, allowed: processingAllowed(location, settings) };
        }),
        ...messaging.rows.map((row) => {
          const location = messagingProviderLocation(row.provider, row.mode);
          return { id: row.id, channel: row.channel, brandId: row.brand_id, brandName: row.brand_name, provider: row.provider, role: row.role, mode: row.mode, location, allowed: processingAllowed(location, settings) };
        }),
      ].filter((row) => visible(row.brandId));
      return {
        dataRegion: settings.dataRegion,
        regions: DATA_REGIONS.map((id) => ({ id, available: AVAILABLE_REGIONS.includes(id) })),
        outsideRegionAllowed: settings.outsideRegionAllowed,
        providers,
      };
    });
  }

  /** PATCH /v1/company/data-region { dataRegion?, outsideRegionAllowed? } (company:edit). Audited. */
  async update(company: CompanyContext, body: unknown): Promise<DataRegionView> {
    const input = objectWithOnly(body, ['dataRegion', 'outsideRegionAllowed']);
    const problems: { field: string; code: 'field_invalid' | 'invalid_choice' }[] = [];
    if (input.dataRegion !== undefined && !isDataRegion(input.dataRegion)) problems.push({ field: 'dataRegion', code: 'invalid_choice' });
    if (input.outsideRegionAllowed !== undefined && typeof input.outsideRegionAllowed !== 'boolean') problems.push({ field: 'outsideRegionAllowed', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (input.dataRegion !== undefined && !AVAILABLE_REGIONS.includes(input.dataRegion as DataRegion)) throw new ApiError(409, 'data_region_not_available');
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await regionSettings(client, company.tenantId);
      const after = {
        dataRegion: (input.dataRegion as DataRegion | undefined) ?? before.dataRegion,
        outsideRegionAllowed: (input.outsideRegionAllowed as boolean | undefined) ?? before.outsideRegionAllowed,
      };
      if (after.dataRegion === before.dataRegion && after.outsideRegionAllowed === before.outsideRegionAllowed) return;
      const { rows } = await client.query<{ display_name: string }>(
        'UPDATE tenant.companies SET data_region = $2, providers_outside_region = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING display_name',
        [company.tenantId, after.dataRegion, after.outsideRegionAllowed, company.userId],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'data_region', id: company.tenantId, label: rows[0]?.display_name ?? null },
        before,
        after,
      });
    });
    return this.view(company);
  }
}
