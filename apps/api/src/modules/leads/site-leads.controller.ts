import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { LeadRoiService } from './lead-roi.service.js';
import { QualifyingService } from './qualifying.service.js';
import { SiteLeadsService } from './site-leads.service.js';

function headersOf(request: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(request.headers)) out[name] = Array.isArray(value) ? value[0] : value;
  return out;
}

/**
 * M08-07: Settings › Lead sites. campaigns:view reads the connections, their health and the
 * catalogue (Agency: their brands only) and tries the "paste an email" box; company:edit connects,
 * pauses, archives and sends a test enquiry; company:edit with contacts:edit takes pasted emails and
 * CSV files as leads.
 */
@Controller('site-leads/connections')
export class SiteLeadsController {
  constructor(@Inject(SiteLeadsService) private readonly sites: SiteLeadsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.sites.list(company);
  }

  @Post()
  @RequirePermission('company:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sites.create(company, body);
  }

  @Get(':id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sites.get(company, id);
  }

  @Put(':id')
  @RequirePermission('company:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sites.update(company, id, body);
  }

  @Post(':id/parse')
  @HttpCode(200)
  @RequirePermission('campaigns:view')
  parse(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sites.parse(company, id, body);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermission('company:edit')
  test(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sites.sendTest(company, id);
  }

  @Post(':id/csv/preview')
  @HttpCode(200)
  @RequirePermission('company:edit')
  csvPreview(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sites.csvPreview(company, id, body);
  }

  @Post(':id/csv')
  @HttpCode(200)
  @RequirePermission('company:edit')
  csvImport(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sites.csvImport(company, id, body);
  }
}

/**
 * M08-07: a lead site's signed webhook (our JSON, or a forwarded notification email). No session
 * and no same-origin check (another server posts it): the signature over the raw body is the proof
 * (app-setup.ts and security/same-origin.ts list the exemption).
 */
@Controller('public/site-leads')
export class PublicSiteLeadsController {
  constructor(@Inject(SiteLeadsService) private readonly sites: SiteLeadsService) {}

  @Public()
  @Post(':id')
  @HttpCode(200)
  receive(@Param('id') id: string, @Req() request: Request) {
    const headers = headersOf(request);
    return this.sites.receive(id, Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0), headers, headers[CLIENT_IP_HEADER] ?? null);
  }
}

/**
 * M08-10: Leads › Cost per lead & ROI. analytics:view reads the report and exports it (the won
 * person's name masked without contacts:view); budget:edit types costs per source and month.
 */
@Controller('lead-roi')
export class LeadRoiController {
  constructor(@Inject(LeadRoiService) private readonly roi: LeadRoiService) {}

  @Get()
  @RequirePermission('analytics:view')
  report(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.roi.report(company, query);
  }

  @Get('export.csv')
  @RequirePermission('analytics:view')
  async exportCsv(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.roi.exportCsv(company, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('costs')
  @RequirePermission('analytics:view')
  costs(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.roi.costs(company, query);
  }

  @Post('costs')
  @RequirePermission('budget:edit')
  addCost(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.roi.addCost(company, body);
  }

  @Put('costs/:id')
  @RequirePermission('budget:edit')
  updateCost(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.roi.updateCost(company, id, body);
  }
}

/** M08-08 follow-up: the brand's WhatsApp qualifying flow (campaigns:view reads; company:edit changes). */
@Controller('qualifying-flows')
export class QualifyingController {
  constructor(@Inject(QualifyingService) private readonly flows: QualifyingService) {}

  @Get('leads/:leadId')
  @RequirePermission('campaigns:view')
  forLead(@CurrentCompany() company: CompanyContext, @Param('leadId') leadId: string) {
    return this.flows.forLead(company, leadId);
  }

  @Get(':brandId')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.flows.get(company, brandId);
  }

  @Put(':brandId')
  @RequirePermission('company:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.flows.save(company, brandId, body);
  }
}
