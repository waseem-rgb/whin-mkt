import { Body, Controller, Get, Headers, HttpCode, Inject, Options, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { AppPushTokensService } from './app-tokens.service.js';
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

  /** M20-04: test the Android (FCM) or iOS (APNs) keys: practice signs on this computer; live asks the provider. */
  @Post('settings/:brandId/test')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  test(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.settings.testConnection(company, brandId, body);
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

/**
 * M20-04: the SDKs' app push calls, beside the Events API (same write key, same CORS, no cookie):
 * POST /v1/public/cdp/push-token registers a device's FCM / APNs token for an identified person
 * with push consent; POST /v1/public/cdp/push-opened reports the app opened from a push.
 */
@Controller('public/cdp')
export class PublicAppPushController {
  constructor(@Inject(AppPushTokensService) private readonly tokens: AppPushTokensService) {}

  private cors(response: Response): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.setHeader('Access-Control-Max-Age', '600');
  }

  private meta(request: Request) {
    const ip = request.headers[CLIENT_IP_HEADER];
    const auth = request.headers.authorization;
    const agent = request.headers['user-agent'];
    return { authorization: typeof auth === 'string' ? auth : undefined, clientIp: typeof ip === 'string' ? ip : null, userAgent: typeof agent === 'string' ? agent : null };
  }

  @Options(['push-token', 'push-opened'])
  @Public()
  preflight(@Res() response: Response) {
    this.cors(response);
    response.status(204).end();
  }

  @Post('push-token')
  @Public()
  @HttpCode(200)
  register(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.cors(response);
    return this.tokens.register(body, this.meta(request));
  }

  @Post('push-opened')
  @Public()
  @HttpCode(200)
  opened(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.cors(response);
    return this.tokens.opened(body, this.meta(request));
  }
}
