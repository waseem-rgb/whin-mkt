import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { FinanceSpendService } from './finance-spend.service.js';
import { SpendImportsService } from './spend-imports.service.js';
import { SpendService } from './spend.service.js';

/**
 * M03-04, M03-03: Budget & spend. budget:view reads; budget:edit enters, imports and tags spend,
 * refreshes Finance and retries the budget sync; integrations:manage (Owner and Marketing manager)
 * switches the spend source.
 */
@Controller('spend')
export class SpendController {
  constructor(
    @Inject(SpendService) private readonly spend: SpendService,
    @Inject(FinanceSpendService) private readonly finance: FinanceSpendService,
    @Inject(SpendImportsService) private readonly imports: SpendImportsService,
  ) {}

  @Get('overview')
  @RequirePermission('budget:view')
  overview(@CurrentCompany() company: CompanyContext, @Query('planId') planId?: string) {
    return this.spend.overview(company, planId);
  }

  @Get('plans/:id')
  @RequirePermission('budget:view')
  planTotals(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.spend.totalsByLine(id, company.tenantId);
  }

  @Post('plans/:id/finance-sync')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  syncPlan(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.finance.syncPlan(company, id);
  }

  @Get('entries')
  @RequirePermission('budget:view')
  entries(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.spend.listEntries(company, query);
  }

  @Post('entries')
  @RequirePermission('budget:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.spend.createEntry(company, body);
  }

  @Patch('entries/:id')
  @RequirePermission('budget:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.spend.updateEntry(company, id, body);
  }

  @Post('entries/:id/remove')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.spend.removeEntry(company, id);
  }

  @Post('receipts')
  @RequirePermission('budget:edit')
  upload(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.spend.uploadReceipt(company, body);
  }

  @Get('receipts/:id')
  @RequirePermission('budget:view')
  async receipt(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res() response: Response) {
    const file = await this.spend.receipt(company, id);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/[^\w.\- ]/g, '_')}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(file.data);
  }

  @Get('untagged')
  @RequirePermission('budget:view')
  untagged(@CurrentCompany() company: CompanyContext) {
    return this.spend.untagged(company);
  }

  @Post('tag')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  tag(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.spend.tag(company, body);
  }

  @Post('source')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  async source(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    const view = await this.spend.setSource(company, body);
    // Switching to WHIN-Finance pulls its spend at once.
    if (view.source === 'finance') return this.finance.refreshNow(company);
    return view;
  }

  @Post('refresh')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  refresh(@CurrentCompany() company: CompanyContext) {
    return this.finance.refreshNow(company);
  }

  @Post('imports')
  @RequirePermission('budget:edit')
  importUpload(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.imports.upload(company, body);
  }

  @Post('imports/:id/preview')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  importPreview(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.imports.preview(company, id, body, auth.user.language);
  }

  @Post('imports/:id/commit')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  importCommit(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.imports.commit(company, id, body, auth.user.language);
  }
}
