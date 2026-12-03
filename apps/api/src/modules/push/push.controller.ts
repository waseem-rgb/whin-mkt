import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { PushPublicService } from './push-public.service.js';
import { PushSendsService } from './push-sends.service.js';
import { PushSettingsService } from './push-settings.service.js';

/**
 * M07-07: push notifications. channels:view reads each brand's push set-up (never the keys);
 * integrations:manage makes the VAPID keys and saves the FCM / APNs keys. campaigns:view reads pushes,
 * their report and CSV (Agency: their brands only); sends:send sets them up, schedules and cancels.
 */
@Controller('push')
export class PushController {
  constructor(
    @Inject(PushSettingsService) private readonly settings: PushSettingsService,
    @Inject(PushSendsService) private readonly sends: PushSendsService,
  ) {}

  @Get('settings')
  @RequirePermission('channels:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.settings.list(company);
  }

  @Post('settings/:brandId/vapid')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  vapid(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.settings.generateVapid(company, brandId, body);
  }

  @Put('settings/:brandId')
  @RequirePermission('integrations:manage')
  save(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.settings.save(company, brandId, body);
  }

  @Get('send-options')
  @RequirePermission('sends:send')
  options(@CurrentCompany() company: CompanyContext) {
    return this.sends.options(company);
  }

  @Get('sends')
  @RequirePermission('campaigns:view')
  sendsList(@CurrentCompany() company: CompanyContext) {
    return this.sends.list(company);
  }

  @Post('sends')
  @RequirePermission('sends:send')
  create(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.sends.create(company, body, auth.user.language);
  }

  @Get('sends/:id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.sends.get(company, id, auth.user.language);
  }

  @Patch('sends/:id')
  @RequirePermission('sends:send')
  update(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.update(company, id, body, auth.user.language);
  }

  @Post('sends/:id/schedule')
  @HttpCode(200)
  @RequirePermission('sends:send')
  schedule(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.schedule(company, id, body, auth.user.language);
  }

  @Post('sends/:id/cancel')
  @HttpCode(200)
  @RequirePermission('sends:send')
  cancel(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.sends.cancel(company, id, auth.user.language);
  }

  @Get('sends/:id/deliveries')
  @RequirePermission('campaigns:view')
  deliveries(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.sends.deliveries(company, id, query);
  }

  @Get('sends/:id/report.csv')
  @RequirePermission('campaigns:view')
  async exportCsv(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.sends.exportCsv(company, id);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  /** This computer only: what the browser would report (delivered, clicked) for the mock push service. */
  @Post('sends/:id/simulate')
  @HttpCode(200)
  @RequirePermission('sends:send')
  simulate(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.sends.simulate(company, id, body, auth.user.language);
  }
}

/** M07-07: the subscribe prompt of a brand's site (no sign-in: the public site key names the brand). */
@Controller('public/push')
export class PublicPushController {
  constructor(
    @Inject(PushPublicService) private readonly push: PushPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  private async limit(request: Request, siteKey: string, name: string, perKey: number, perAddress: number): Promise<string | null> {
    const address = request.headers[CLIENT_IP_HEADER];
    const ip = typeof address === 'string' ? address : null;
    await checkLimits(this.database.pool, [
      { key: `${name}:site:${siteKey.slice(0, 48)}`, max: perKey, seconds: 15 * 60 },
      { key: `${name}:ip:${ip ?? 'unknown'}`, max: perAddress, seconds: 15 * 60 },
    ]);
    return ip;
  }

  @Get(':siteKey')
  @Public()
  prompt(@Param('siteKey') siteKey: string, @Query('lang') lang?: string) {
    return this.push.prompt(siteKey, lang);
  }

  @Post(':siteKey/subscribe')
  @HttpCode(201)
  @Public()
  async subscribe(@Req() request: Request, @Param('siteKey') siteKey: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    const ip = await this.limit(request, siteKey, 'push-subscribe', 600, 30);
    return this.push.subscribe(siteKey, body, { ip, userAgent: userAgent ?? null });
  }

  @Post(':siteKey/unsubscribe')
  @HttpCode(200)
  @Public()
  async unsubscribe(@Req() request: Request, @Param('siteKey') siteKey: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    const ip = await this.limit(request, siteKey, 'push-unsubscribe', 600, 30);
    return this.push.unsubscribe(siteKey, body, { ip, userAgent: userAgent ?? null });
  }
}

/** MF-2: the confirmation link of a push sign-up (double opt-in; the page posts it when the person presses "Confirm"). */
@Controller('public/push-confirm')
export class PublicPushConfirmController {
  constructor(
    @Inject(PushPublicService) private readonly push: PushPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Post(':token')
  @HttpCode(200)
  @Public()
  async confirm(@Req() request: Request, @Param('token') token: string, @Headers('user-agent') userAgent?: string) {
    const address = request.headers[CLIENT_IP_HEADER];
    const ip = typeof address === 'string' ? address : null;
    await checkLimits(this.database.pool, [{ key: `push-confirm:ip:${ip ?? 'unknown'}`, max: 30, seconds: 15 * 60 }]);
    return this.push.confirm(token, { ip, userAgent: userAgent ?? null });
  }
}
