import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ActivitiesService } from './activities.service.js';
import { CampaignsService } from './campaigns.service.js';

/** M04-02: a campaign's activities. campaigns:view reads; campaigns:edit creates, changes and removes. */
@Controller('campaigns/:campaignId')
export class ActivitiesController {
  constructor(
    @Inject(ActivitiesService) private readonly activities: ActivitiesService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  @Get('activities')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string) {
    return this.activities.list(company, campaignId);
  }

  /** { type, name, destinationUrl?, utm?, activityId? } → { generated, utm, trackedUrl } (nothing saved). */
  @Post('activities/utm-preview')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  utmPreview(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Body() body: unknown) {
    return this.activities.utmPreview(company, campaignId, body);
  }

  @Post('activities')
  @RequirePermission('campaigns:edit')
  create(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Body() body: unknown) {
    return this.activities.create(company, campaignId, body);
  }

  @Patch('activities/:activityId')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Param('activityId') activityId: string, @Body() body: unknown) {
    return this.activities.update(company, campaignId, activityId, body);
  }

  @Delete('activities/:activityId')
  @RequirePermission('campaigns:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Param('activityId') activityId: string) {
    return this.activities.remove(company, campaignId, activityId);
  }

  /** M04-03: { shiftDays, dryRun? } — move the campaign (and its activities) by whole days. */
  @Post('reschedule')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  reschedule(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Body() body: unknown) {
    return this.campaigns.reschedule(company, campaignId, body);
  }
}

/** M04-03: the marketing calendar and its ICS download (campaigns:view). */
@Controller('calendar')
export class CalendarController {
  constructor(@Inject(ActivitiesService) private readonly activities: ActivitiesService) {}

  /** ?from=&to=&channel=&brand=&campaign= (at most 93 days) */
  @Get()
  @RequirePermission('campaigns:view')
  calendar(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.activities.calendar(company, query);
  }

  @Get('export')
  @RequirePermission('campaigns:view')
  async export(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { ics, from, to } = await this.activities.ics(company, auth.user.language, query);
    response.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="marketing-calendar-${from}-${to}.ics"`);
    response.setHeader('Cache-Control', 'no-store');
    return ics;
  }
}
