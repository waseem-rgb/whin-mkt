import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { DashboardsService } from './dashboards.service.js';
import { HomeFiguresService } from './home-figures.service.js';
import { WeeklyReportService } from './weekly-report.service.js';

/**
 * M10-01: Home figures and saved dashboards; M10-05: the Analyst agent's weekly report. Reading
 * figures and dashboards needs analytics:view; saving dashboards campaigns:edit; reports budget:view;
 * the schedule and Run now company:edit. The services check the rest (analytics:view everywhere;
 * sharing: every brand; reports: not brand-scoped; Run now: agents:use too).
 */
@Controller('analytics')
export class DashboardsController {
  constructor(
    @Inject(HomeFiguresService) private readonly home: HomeFiguresService,
    @Inject(DashboardsService) private readonly dashboards: DashboardsService,
    @Inject(WeeklyReportService) private readonly reports: WeeklyReportService,
  ) {}

  @Get('home')
  @RequirePermission('analytics:view')
  figures(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.home.home(company, query);
  }

  @Get('dashboards')
  @RequirePermission('analytics:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.dashboards.list(company);
  }

  @Post('dashboards')
  @RequirePermission('campaigns:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.dashboards.create(company, body);
  }

  @Get('dashboards/:id')
  @RequirePermission('analytics:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.dashboards.get(company, id);
  }

  @Put('dashboards/:id')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.dashboards.update(company, id, body);
  }

  @Delete('dashboards/:id')
  @HttpCode(204)
  @RequirePermission('campaigns:edit')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.dashboards.remove(company, id);
  }

  @Get('weekly-reports')
  @RequirePermission('budget:view')
  reportsOverview(@CurrentCompany() company: CompanyContext) {
    return this.reports.overview(company);
  }

  @Put('weekly-reports/settings')
  @RequirePermission('company:edit')
  reportSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.reports.updateSettings(company, body);
  }

  @Put('weekly-reports/subscription')
  @RequirePermission('budget:view')
  subscription(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.reports.subscribe(company, body);
  }

  @Post('weekly-reports/run')
  @HttpCode(200)
  @RequirePermission('company:edit')
  runNow(@CurrentCompany() company: CompanyContext) {
    return this.reports.runNow(company);
  }

  /** CW-2 (WD-130): release a report held because a name looked like an instruction to the AI. */
  @Post('weekly-reports/:id/release')
  @HttpCode(200)
  @RequirePermission('company:edit')
  release(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.reports.release(company, id);
  }

  @Get('weekly-reports/:id')
  @RequirePermission('budget:view')
  report(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.reports.get(company, id, auth.user.language);
  }
}
