import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { EmailReportsService } from './reports.service.js';
import { SendsService } from './sends.service.js';
import { SuppressionsService } from './suppressions.service.js';

/**
 * M06-03: email sends. campaigns:view reads (Viewer: read-only; Agency: their brands), sends:send
 * sets up, tests, schedules and cancels. Recipient addresses are masked without contacts:view.
 */
@Controller('email')
export class SendsController {
  constructor(@Inject(SendsService) private readonly sends: SendsService) {}

  @Get('sends')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.sends.list(company, query);
  }

  /** ?activityId= : brands, domains, approved email templates, lists and segments, the team. */
  @Get('send-options')
  @RequirePermission('campaigns:view')
  options(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.sends.options(company, query);
  }

  @Post('sends')
  @RequirePermission('sends:send')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sends.create(company, body);
  }

  @Get('sends/:id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sends.get(company, id);
  }

  @Patch('sends/:id')
  @RequirePermission('sends:send')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.update(company, id, body);
  }

  @Get('sends/:id/messages')
  @RequirePermission('campaigns:view')
  messages(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.sends.messages(company, id, query);
  }

  @Post('sends/:id/test')
  @RequirePermission('sends:send')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.testSend(company, id, body, auth.user.language);
  }

  /** The email builder's "Send a test to me". */
  @Post('template-test')
  @RequirePermission('sends:send')
  @HttpCode(200)
  testTemplate(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.sends.testTemplate(company, body, auth.user.language);
  }

  @Post('sends/:id/schedule')
  @RequirePermission('sends:send')
  @HttpCode(200)
  schedule(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.schedule(company, id, body, auth.user.language);
  }

  @Post('sends/:id/cancel')
  @RequirePermission('sends:send')
  @HttpCode(200)
  cancel(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sends.cancel(company, id);
  }
}

/**
 * M06-04: Settings › Channels › Suppression list. channels:view reads, contacts:edit adds by hand,
 * company:edit (Owners, Marketing managers) lifts, contacts:export downloads the CSV.
 */
@Controller('email/suppressions')
export class SuppressionsController {
  constructor(@Inject(SuppressionsService) private readonly suppressions: SuppressionsService) {}

  @Get()
  @RequirePermission('channels:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.suppressions.list(company, query);
  }

  @Get('export')
  @RequirePermission('contacts:export')
  async export(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const csv = await this.suppressions.exportCsv(company, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="suppression-list-${new Date().toISOString().slice(0, 10)}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Post()
  @RequirePermission('contacts:edit')
  add(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.suppressions.add(company, body);
  }

  @Post(':id/lift')
  @RequirePermission('company:edit')
  @HttpCode(200)
  lift(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.suppressions.lift(company, id, body);
  }
}

/**
 * M06-04: the one-click unsubscribe link in every sent email (List-Unsubscribe, RFC 8058). No
 * sign-in: the signed link names the message. POST needs no same-origin header (mail providers post
 * it; security/same-origin.ts lists the exemption). Limited per link and per address.
 */
@Controller('public/email')
export class PublicUnsubscribeController {
  constructor(
    @Inject(SuppressionsService) private readonly suppressions: SuppressionsService,
    @Inject(Database) private readonly database: Database,
  ) {}

  private async limit(request: Request, token: string): Promise<void> {
    const address = request.headers[CLIENT_IP_HEADER];
    await checkLimits(this.database.pool, [
      { key: `email-unsub:token:${SuppressionsService.tokenKey(token)}`, max: 20, seconds: 15 * 60 },
      { key: `email-unsub:ip:${typeof address === 'string' ? address : 'unknown'}`, max: 300, seconds: 15 * 60 },
    ]);
  }

  @Get('unsubscribe/:token')
  @Public()
  page(@Param('token') token: string) {
    return this.suppressions.unsubscribePage(token);
  }

  @Post('unsubscribe/:token')
  @Public()
  @HttpCode(200)
  async unsubscribe(@Req() request: Request, @Param('token') token: string, @Headers('user-agent') _userAgent?: string) {
    await this.limit(request, token);
    return this.suppressions.unsubscribe(token);
  }
}

/**
 * M06-05: email reports. campaigns:view reads (Viewer read-only; Agency only their brands); the
 * per-recipient CSV needs contacts:view; every export is audited. The engagement simulator is for
 * the local mock provider only (integrations:manage).
 */
@Controller('email')
export class EmailReportsController {
  constructor(@Inject(EmailReportsService) private readonly reports: EmailReportsService) {}

  @Get('reports')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.reports.list(company, query);
  }

  @Get('sends/:id/report')
  @RequirePermission('campaigns:view')
  report(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.reports.report(company, id, query);
  }

  @Get('sends/:id/report/export')
  @RequirePermission('campaigns:view')
  async export(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.reports.exportCsv(company, id, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Post('sends/:id/simulate-engagement')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  simulate(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.reports.simulateEngagement(company, id);
  }
}

/**
 * M06-05: the tracked-link address behind /r/<token> in every sent email. No sign-in: the signed
 * token names the company, the recipient row and the link; the answer is the address recorded for
 * that link of that send (never one from the request). Limited per link and per address.
 */
@Controller('public/email')
export class PublicClickController {
  constructor(
    @Inject(EmailReportsService) private readonly reports: EmailReportsService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get('click/:token')
  @Public()
  async click(@Req() request: Request, @Param('token') token: string) {
    const address = request.headers[CLIENT_IP_HEADER];
    await checkLimits(this.database.pool, [
      { key: `email-click:token:${SuppressionsService.tokenKey(token)}`, max: 30, seconds: 15 * 60 },
      { key: `email-click:ip:${typeof address === 'string' ? address : 'unknown'}`, max: 600, seconds: 15 * 60 },
    ]);
    return this.reports.click(token);
  }
}
