import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { parseChannelInput } from './channel-input.js';
import { ChannelsService } from './channels.service.js';
import { EmailEventsService } from './events.service.js';
import { SendingGateService } from './sending-gate.service.js';

/**
 * M06-06, M06-01: Settings › Channels (email). channels:view reads each brand's provider, domains,
 * DNS status and limits (never a key; Agency: their brands only); integrations:manage changes,
 * tests and checks them; sends:send may try the sending gate and send a test email to themselves.
 */
@Controller('email')
export class EmailController {
  constructor(
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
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

  @Put('channels/:brandId')
  @RequirePermission('integrations:manage')
  save(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.channels.save(company, brandId, parseChannelInput(body));
  }

  @Post('channels/:brandId/test')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.channels.test(company, brandId);
  }

  @Post('channels/:brandId/webhook-secret')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  rollSecret(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.channels.rollWebhookSecret(company, brandId);
  }

  @Post('channels/:brandId/domains')
  @RequirePermission('integrations:manage')
  addDomain(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: { domain?: unknown } | undefined) {
    return this.channels.addDomain(company, brandId, body?.domain);
  }

  @Patch('domains/:id')
  @RequirePermission('integrations:manage')
  setWarmup(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: { warmup?: unknown } | undefined) {
    return this.channels.setWarmup(company, id, body?.warmup);
  }

  @Post('domains/:id/check')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  check(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.channels.check(company, id);
  }

  @Post('domains/:id/mock-dns')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  mockDns(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.channels.publishMockDns(company, id);
  }

  @Post('channels/:brandId/simulate')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  simulate(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.gate.simulate(company, brandId, body);
  }

  @Post('channels/:brandId/check-send')
  @RequirePermission('sends:send')
  @HttpCode(200)
  checkSend(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.gate.dryRun(company, brandId, body, auth.user.language);
  }

  @Post('channels/:brandId/test-send')
  @RequirePermission('sends:send')
  @HttpCode(200)
  testSend(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.gate.testSend(company, brandId, body, { email: auth.user.email, name: auth.user.name }, auth.user.language);
  }

  @Get('channels/:brandId/events')
  @RequirePermission('channels:view')
  async recent(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    const view = await this.channels.get(company, brandId);
    if (!view.config) return { items: [] };
    return { items: await this.events.recent(company.tenantId, view.config.id, company.permissions.includes('contacts:view')) };
  }

  /**
   * Provider webhooks. No session and no same-origin check (another server posts them): the
   * provider's signature over the raw body with the config's keys is the proof (app-setup.ts and
   * security/same-origin.ts list the exemption). Any content type: Amazon SNS posts text/plain.
   */
  @Public()
  @Post('webhooks/:configId')
  @HttpCode(200)
  webhook(@Param('configId') configId: string, @Req() request: Request) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
    const clientIp = headers[CLIENT_IP_HEADER] ?? null;
    return this.events.receive(configId, raw, headers, clientIp);
  }
}
