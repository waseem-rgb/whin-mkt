import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { ComplianceGuardService } from './compliance-guard.service.js';
import { parseGuardRequest } from './guard-input.js';

/** Most people a schedule-time summary looks at in one call. */
const MAX_AUDIENCE = 50_000;

/**
 * M07-08: the Compliance guard for people who send (sends:send). Nothing is sent or stored:
 * - POST /v1/compliance/check: one recipient (a contact, or a typed number / address).
 * - POST /v1/compliance/check-audience: a segment or list, summed up (what scheduling shows).
 * Agency members may check only their brands' contacts and segments.
 */
@Controller('compliance')
export class ComplianceController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  @Post('check')
  @RequirePermission('sends:send')
  @HttpCode(200)
  async check(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    const country = await this.companyCountry(company);
    const request = parseGuardRequest(body, false, country);
    if (request.recipient.contactId) await this.visibleContact(company, request.recipient.contactId);
    return this.guard.check(company.tenantId, request.context, request.recipient, auth.user.language);
  }

  @Post('check-audience')
  @RequirePermission('sends:send')
  @HttpCode(200)
  async checkAudience(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    const country = await this.companyCountry(company);
    const request = parseGuardRequest(body, true, country);
    await this.visibleSegment(company, request.segmentId!);
    const all: string[] = [];
    while (all.length < MAX_AUDIENCE) {
      const page = await this.segments.members(company.tenantId, request.segmentId!, { marketableFor: [], limit: 10_000, ...(all.length ? { after: all[all.length - 1] } : {}) });
      all.push(...page);
      if (page.length < 10_000) break;
    }
    const { summary } = await this.guard.checkAudience(company.tenantId, request.context, all.slice(0, MAX_AUDIENCE).map((contactId) => ({ contactId })), auth.user.language);
    return summary;
  }

  private companyCountry(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country);
  }

  private async visibleContact(company: CompanyContext, contactId: string): Promise<void> {
    const ok = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1 AND ($2::uuid[] IS NULL OR brand_ids && $2::uuid[])', [contactId, company.brandIds]);
      return rows.length > 0;
    });
    if (!ok) throw ApiError.notFound();
  }

  private async visibleSegment(company: CompanyContext, segmentId: string): Promise<void> {
    const ok = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query('SELECT 1 FROM segments.segments WHERE id = $1 AND ($2::uuid[] IS NULL OR brand_id = ANY($2::uuid[]))', [segmentId, company.brandIds]);
      return rows.length > 0;
    });
    if (!ok) throw ApiError.notFound();
  }
}
