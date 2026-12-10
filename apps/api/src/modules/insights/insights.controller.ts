import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { AskService } from './ask.service.js';
import { ReportsService } from './reports.service.js';
import { AnomaliesService } from './anomalies.service.js';
import { BriefingService } from './briefing.service.js';
import { WhyService } from './why.service.js';
import { checkedPlan, InsightsService } from './insights.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';

/**
 * M25: Ask your data. Everything needs analytics:view; the services check the rest (money needs
 * budget:view, company words company:edit, Agency only its brands).
 */
@Controller('insights')
export class InsightsController {
  constructor(
    @Inject(InsightsService) private readonly insights: InsightsService,
    @Inject(AskService) private readonly asks: AskService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(AnomaliesService) private readonly anomalies: AnomaliesService,
    @Inject(BriefingService) private readonly briefing: BriefingService,
    @Inject(WhyService) private readonly whys: WhyService,
  ) {}

  /** M25-09: why a figure changed (the drivers, with the reader's own rights). */
  @Post('why')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  why(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.whys.why(company, body, auth.user.language);
  }

  /** M25-06: my daily briefing (each person's own). */
  @Get('briefing')
  @RequirePermission('analytics:view')
  myBriefing(@CurrentCompany() company: CompanyContext) {
    return this.briefing.mine(company);
  }

  @Put('briefing/settings')
  @RequirePermission('analytics:view')
  briefingSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.briefing.updateSettings(company, body);
  }

  @Post('briefing/now')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  briefingNow(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth) {
    return this.briefing.now(company, auth.user.language);
  }

  /** M25-07: anomaly alerts (company-wide figures; settings need company:edit). */
  @Get('anomalies')
  @RequirePermission('analytics:view')
  listAnomalies(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth) {
    return this.anomalies.list(company, auth.user.language);
  }

  @Put('anomalies/settings')
  @RequirePermission('company:edit')
  anomalySettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.anomalies.updateSettings(company, body);
  }

  @Post('anomalies/check')
  @HttpCode(200)
  @RequirePermission('company:edit')
  checkAnomalies(@CurrentCompany() company: CompanyContext) {
    return this.anomalies.checkNow(company);
  }

  @Post('anomalies/:id/dismiss')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  dismissAnomaly(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.anomalies.dismiss(company, id, auth.user.language);
  }

  /** M25-05: scheduled AI reports (managing needs company:edit; everyone sees their own copies). */
  @Get('reports')
  @RequirePermission('analytics:view')
  listReports(@CurrentCompany() company: CompanyContext) {
    return this.reports.list(company);
  }

  @Post('reports')
  @RequirePermission('company:edit')
  createReport(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.reports.create(company, body);
  }

  @Put('reports/:id')
  @RequirePermission('company:edit')
  updateReport(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reports.update(company, id, body);
  }

  @Put('reports/:id/status')
  @RequirePermission('company:edit')
  reportStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reports.setStatus(company, id, body);
  }

  @Post('reports/:id/run')
  @HttpCode(200)
  @RequirePermission('company:edit')
  runReport(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.reports.runNow(company, id);
  }

  @Delete('reports/:id')
  @HttpCode(204)
  @RequirePermission('company:edit')
  async removeReport(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.reports.remove(company, id);
  }

  /** M25-01: a question in plain words; the answer is kept in the person's history. */
  @Post('ask')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  ask(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.asks.ask(company, body);
  }

  /** M25-04: a saved plan answered now (dashboard widgets), in the reader's language and rights. */
  @Post('answer')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  answer(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.asks.answerPlan(company, body, auth.user.language);
  }

  /** M25-04: Save to dashboard. */
  @Post('questions/:id/pin')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  pin(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.asks.pin(company, id, body);
  }

  @Get('conversations')
  @RequirePermission('analytics:view')
  conversations(@CurrentCompany() company: CompanyContext) {
    return this.asks.conversations(company);
  }

  @Get('conversations/:id')
  @RequirePermission('analytics:view')
  conversation(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.asks.conversation(company, id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  @RequirePermission('analytics:view')
  async removeConversation(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.asks.removeConversation(company, id);
  }

  /** M25-02: the trusted metric definitions with their SQL, and the company's words. */
  @Get('metrics')
  @RequirePermission('analytics:view')
  metrics(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth) {
    return this.insights.catalogue(company, auth.user.language);
  }

  @Post('metrics/words')
  @RequirePermission('company:edit')
  addWord(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.insights.addWord(company, body);
  }

  @Delete('metrics/words/:id')
  @HttpCode(204)
  @RequirePermission('company:edit')
  async removeWord(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.insights.removeWord(company, id);
  }

  /** Runs a plan (a metric, period, grouping, filters) with the reader's own rights. */
  @Post('run')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  async run(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    const input = objectWithOnly(body, ['plan']);
    const result = await this.insights.runPlan(company, checkedPlan(input.plan));
    return { plan: result.plan, metric: result.metric.key, range: result.range, previousRange: result.previousRange, rows: result.rows, previous: result.previous, truncated: result.truncated, companyCurrency: result.companyCurrency, working: result.working };
  }
}
