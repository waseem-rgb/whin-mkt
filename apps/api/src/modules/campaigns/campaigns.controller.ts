import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { CampaignsService } from './campaigns.service.js';

/**
 * M04-01, M04-04, M04-06: campaigns. campaigns:view reads; campaigns:edit creates, changes,
 * submits, pauses, resumes, completes and archives; deciding happens in the Inbox
 * (campaign.approval, campaigns:approve). The approval rules are changed by an Owner (limits:edit).
 */
@Controller('campaigns')
export class CampaignsController {
  constructor(@Inject(CampaignsService) private readonly campaigns: CampaignsService) {}

  /** ?q=&status=&channel=&brand=&plan=&owner=&from=&to= */
  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.campaigns.list(company, query);
  }

  @Get('export')
  @RequirePermission('campaigns:view')
  async export(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, today } = await this.campaigns.exportCsv(company, auth.user.language, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="campaigns-${today}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    return `﻿${csv}`;
  }

  @Get('options')
  @RequirePermission('campaigns:edit')
  options(@CurrentCompany() company: CompanyContext, @Query('campaign') campaign?: string) {
    return this.campaigns.options(company, campaign && /^[0-9a-f-]{36}$/i.test(campaign) ? campaign : undefined);
  }

  /** { segmentIds, channels } → { total, reachable, leftOut, segments } */
  @Post('audience-preview')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  audiencePreview(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.campaigns.audiencePreview(company, body);
  }

  @Get('approval-rules')
  @RequirePermission('campaigns:view')
  rules(@CurrentCompany() company: CompanyContext) {
    return this.campaigns.approvalRules(company);
  }

  @Put('approval-rules')
  @RequirePermission('limits:edit')
  setRules(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.campaigns.setApprovalRules(company, body);
  }

  @Get('views')
  @RequirePermission('campaigns:view')
  views(@CurrentCompany() company: CompanyContext) {
    return this.campaigns.views(company);
  }

  @Post('views')
  @RequirePermission('campaigns:view')
  saveView(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.campaigns.saveView(company, body);
  }

  @Delete('views/:id')
  @RequirePermission('campaigns:view')
  removeView(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.campaigns.removeView(company, id);
  }

  /** { action: "pause" | "archive", ids } → a result per campaign. */
  @Post('bulk')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  bulk(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.campaigns.bulk(company, auth.user.language, body);
  }

  @Post()
  @RequirePermission('campaigns:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.campaigns.create(company, body);
  }

  @Get(':id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.campaigns.get(company, id);
  }

  @Get(':id/activity')
  @RequirePermission('campaigns:view')
  activity(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.campaigns.activity(company, id);
  }

  @Patch(':id')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.campaigns.update(company, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  submit(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.campaigns.submit(company, id);
  }

  /** { action: "pause" | "resume" | "complete" | "archive" } */
  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  move(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.campaigns.move(company, id, body);
  }
}
