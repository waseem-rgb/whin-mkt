import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { mocksAllowed } from '../../mocks.js';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { MessagingChannelsService } from './messaging-channels.service.js';
import { MessagingEventsService } from './messaging-events.service.js';
import { parseChannel, parseProvider, parseRates, parseRole, parseSender } from './messaging-input.js';
import { MessagingSendService } from './messaging-send.service.js';

/**
 * M07-09: Settings › Channels (WhatsApp, SMS). channels:view reads each brand's sender, providers,
 * status and rates (never a key; Agency: their brands only); integrations:manage changes, tests and
 * removes them and sets rates; sends:send may send a test message (through the Compliance guard).
 */
@Controller('messaging')
export class MessagingController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(MessagingSendService) private readonly sends: MessagingSendService,
    @Inject(MessagingEventsService) private readonly events: MessagingEventsService,
    @Inject(APP_CONFIG) private readonly appConfig: AppConfig,
  ) {}

  @Get('channels')
  @RequirePermission('channels:view')
  async list(@CurrentCompany() company: CompanyContext) {
    return { items: await this.channels.list(company) };
  }

  @Get('channels/:brandId')
  @RequirePermission('channels:view')
  get(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.channels.get(company, brandId);
  }

  @Put('channels/:brandId/:channel/sender')
  @RequirePermission('integrations:manage')
  async saveSender(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Body() body: unknown) {
    const kind = parseChannel(channel);
    return this.channels.saveSender(company, brandId, kind, parseSender(kind, body, await this.country(company)));
  }

  /** M20-03: { name, action: register | approved | rejected, reason? } for an SMS sender ID (audited). */
  @Post('channels/:brandId/sms/sender-ids')
  @RequirePermission('integrations:manage')
  senderRegistration(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.channels.senderRegistration(company, brandId, body, mocksAllowed(this.appConfig));
  }

  @Put('channels/:brandId/:channel/providers/:role')
  @RequirePermission('integrations:manage')
  saveProvider(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Param('role') role: string, @Body() body: unknown) {
    const kind = parseChannel(channel);
    return this.channels.saveProvider(company, brandId, kind, parseRole(role), parseProvider(kind, body));
  }

  @Delete('channels/:brandId/:channel/providers/:role')
  @RequirePermission('integrations:manage')
  removeProvider(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Param('role') role: string) {
    return this.channels.removeProvider(company, brandId, parseChannel(channel), parseRole(role));
  }

  @Put('channels/:brandId/:channel/providers/:role/rates')
  @RequirePermission('integrations:manage')
  saveRates(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Param('role') role: string, @Body() body: unknown) {
    return this.channels.saveRates(company, brandId, parseChannel(channel), parseRole(role), parseRates(body));
  }

  @Post('channels/:brandId/:channel/providers/:role/test')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Param('role') role: string) {
    return this.channels.test(company, brandId, parseChannel(channel), parseRole(role));
  }

  @Post('channels/:brandId/:channel/test-send')
  @RequirePermission('sends:send')
  @HttpCode(200)
  testSend(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('brandId') brandId: string, @Param('channel') channel: string, @Body() body: unknown) {
    return this.sends.testSend(company, brandId, parseChannel(channel), body, auth.user.language);
  }

  @Post('channels/:brandId/:channel/simulate')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  simulate(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string, @Body() body: unknown) {
    return this.events.simulate(company, brandId, parseChannel(channel), body);
  }

  @Get('channels/:brandId/:channel/messages')
  @RequirePermission('channels:view')
  async messages(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('channel') channel: string) {
    return { items: await this.sends.recent(company, brandId, parseChannel(channel), company.permissions.includes('contacts:view')) };
  }

  /** What a campaign's WhatsApp / SMS messages cost (per channel and currency, decimal text). */
  @Get('costs')
  @RequirePermission('campaigns:view')
  async costs(@CurrentCompany() company: CompanyContext, @Query('campaignId') campaignId: string | undefined) {
    if (!campaignId || !/^[0-9a-f-]{36}$/i.test(campaignId)) return { items: [] };
    return { items: await this.sends.campaignCosts(company, campaignId) };
  }

  /** Meta's subscription handshake: answers the challenge as plain text, only with our verify token. */
  @Public()
  @Get('webhooks/:configId')
  async challenge(@Param('configId') configId: string, @Query() query: Record<string, unknown>, @Res() response: Response) {
    const answer = await this.events.challenge(configId, query);
    response.status(200).type('text/plain').send(answer);
  }

  /**
   * Provider webhooks. No session and no same-origin check (another server posts them): the
   * provider's signature over the raw body is the proof (app-setup.ts and security/same-origin.ts
   * list the exemption). Any content type: Twilio posts form-encoded bodies.
   */
  @Public()
  @Post('webhooks/:configId')
  @HttpCode(200)
  webhook(@Param('configId') configId: string, @Req() request: Request) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
    // M20-02: Gupshup / MSG91 call back to an address with our token (WD-304); it is checked like a header.
    if (typeof request.query.token === 'string' && !headers['x-whin-token']) headers['x-whin-token'] = request.query.token.slice(0, 64);
    return this.events.receive(configId, raw, headers, headers[CLIENT_IP_HEADER] ?? null);
  }

  private country(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country);
  }
}
