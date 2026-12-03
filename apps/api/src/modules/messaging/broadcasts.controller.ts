import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { BroadcastsService } from './broadcasts.service.js';
import { DltTemplatesService } from './dlt-templates.service.js';
import { MessagingChannelsService } from './messaging-channels.service.js';
import { RateCardService } from './rate-card.service.js';

/**
 * M07-03, M07-05, M07-06: WhatsApp broadcasts and SMS campaigns. campaigns:view reads broadcasts,
 * their preview, report and CSV (Agency: their brands only); sends:send sets them up, schedules
 * and cancels them. channels:view reads the rate card and the DLT templates; integrations:manage
 * syncs the rate card, saves DLT registrations and checks the UAE local entity.
 */
@Controller('messaging')
export class BroadcastsController {
  constructor(
    @Inject(BroadcastsService) private readonly broadcasts: BroadcastsService,
    @Inject(RateCardService) private readonly rateCard: RateCardService,
    @Inject(DltTemplatesService) private readonly dlt: DltTemplatesService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
  ) {}

  @Get('broadcast-options')
  @RequirePermission('sends:send')
  options(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.broadcasts.options(company, query);
  }

  @Get('broadcasts')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.broadcasts.list(company, query);
  }

  @Post('broadcasts')
  @RequirePermission('sends:send')
  create(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.broadcasts.create(company, body, auth.user.language);
  }

  @Get('broadcasts/:id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.broadcasts.get(company, id, auth.user.language);
  }

  @Patch('broadcasts/:id')
  @RequirePermission('sends:send')
  update(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.broadcasts.update(company, id, body, auth.user.language);
  }

  @Post('broadcasts/:id/schedule')
  @RequirePermission('sends:send')
  @HttpCode(200)
  schedule(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.broadcasts.schedule(company, id, body, auth.user.language);
  }

  @Post('broadcasts/:id/cancel')
  @RequirePermission('sends:send')
  @HttpCode(200)
  cancel(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.broadcasts.cancel(company, id, auth.user.language);
  }

  @Get('broadcasts/:id/recipients')
  @RequirePermission('campaigns:view')
  recipients(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.broadcasts.recipients(company, id, query);
  }

  @Get('broadcasts/:id/report')
  @RequirePermission('campaigns:view')
  report(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.broadcasts.report(company, id);
  }

  @Get('broadcasts/:id/report.csv')
  @RequirePermission('campaigns:view')
  async exportCsv(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.broadcasts.exportCsv(company, id);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('rate-card')
  @RequirePermission('channels:view')
  rates(@CurrentCompany() company: CompanyContext) {
    return this.rateCard.get(company);
  }

  @Post('rate-card/sync')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  sync(@CurrentCompany() company: CompanyContext) {
    return this.rateCard.sync(company);
  }

  @Get('channels/:brandId/sms/dlt-templates')
  @RequirePermission('channels:view')
  dltTemplates(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.dlt.list(company, brandId);
  }

  @Put('dlt-templates/:templateId')
  @RequirePermission('integrations:manage')
  saveDlt(@CurrentCompany() company: CompanyContext, @Param('templateId') templateId: string, @Body() body: unknown) {
    return this.dlt.save(company, templateId, body);
  }

  @Post('channels/:brandId/sms/local-entity/verify')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  verifyEntity(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.channels.verifyLocalEntity(company, brandId);
  }
}
