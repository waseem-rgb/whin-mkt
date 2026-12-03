import { Body, Controller, Get, Inject, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { AnalyticsService } from './analytics.service.js';

function csv(response: Response, result: { csv: string; filename: string }): string {
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  response.setHeader('Cache-Control', 'no-store');
  return result.csv;
}

/**
 * M10: Analytics & ROI. analytics:view reads the reports and exports them (Viewer too: read-only,
 * names masked without contacts:view; Agency: their brands only); company:edit changes the
 * attribution settings (lookback window, counting sends, default model).
 */
@Controller('analytics')
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get('settings')
  @RequirePermission('analytics:view')
  settings(@CurrentCompany() company: CompanyContext) {
    return this.analytics.settings(company);
  }

  @Put('settings')
  @RequirePermission('company:edit')
  updateSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.analytics.updateSettings(company, body);
  }

  @Get('attribution')
  @RequirePermission('analytics:view')
  attribution(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.analytics.attribution(company, query);
  }

  @Get('roi')
  @RequirePermission('analytics:view')
  roi(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.analytics.campaignRoi(company, query);
  }

  @Get('roi/export.csv')
  @RequirePermission('analytics:view')
  async roiCsv(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    return csv(response, await this.analytics.campaignRoiCsv(company, query));
  }

  @Get('funnel')
  @RequirePermission('analytics:view')
  funnel(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.analytics.funnel(company, query);
  }

  @Get('funnel/export.csv')
  @RequirePermission('analytics:view')
  async funnelCsv(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    return csv(response, await this.analytics.funnelCsv(company, query));
  }
}
