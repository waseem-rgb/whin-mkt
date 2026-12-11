import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../../identity/session-context.js';
import { CLIENT_IP_HEADER } from '../../identity/client-ip.js';
import { HubService } from './hub.service.js';
import { HubSyncService } from './hub-sync.service.js';

/**
 * M22-01 Settings › Connectors. integrations:view reads (never a key or token);
 * integrations:manage connects, maps, syncs and disconnects (checked here, in the API).
 */
@Controller('connectors')
export class HubController {
  constructor(
    @Inject(HubService) private readonly hub: HubService,
    @Inject(HubSyncService) private readonly sync: HubSyncService,
  ) {}

  @Get()
  @RequirePermission('integrations:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.hub.list(company);
  }

  /** The OAuth return (the web app's callback page posts the state and code here). */
  @Post('oauth/callback')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  callback(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.hub.finishOAuth(company, body);
  }

  @Get(':provider')
  @RequirePermission('integrations:view')
  detail(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.hub.detail(company, provider);
  }

  @Post(':provider/keys')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  keys(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.connectWithKeys(company, provider, body);
  }

  @Post(':provider/oauth/start')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  start(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.startOAuth(company, provider, body);
  }

  /** The local mock consent screen's Allow (mock mode only). */
  @Post(':provider/oauth/mock-consent')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  mockConsent(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.mockConsent(company, provider, body);
  }

  @Post(':provider/test')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.hub.test(company, provider);
  }

  @Post(':provider/sync')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  syncNow(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.hub.syncNow(company, provider);
  }

  @Put(':provider/schedule')
  @RequirePermission('integrations:manage')
  schedule(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.saveSchedule(company, provider, body);
  }

  @Put(':provider/mapping')
  @RequirePermission('integrations:manage')
  mapping(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.saveMapping(company, provider, body);
  }

  @Post(':provider/webhook-secret')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  rollSecret(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.hub.rollWebhookSecret(company, provider);
  }

  @Post(':provider/mock/activity')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  activity(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.sync.sampleActivity(company, provider);
  }

  @Post(':provider/mock/failures')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  failures(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.hub.simulateFailure(company, provider, body);
  }

  @Delete(':provider')
  @RequirePermission('integrations:manage')
  disconnect(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.hub.disconnect(company, provider);
  }
}

/**
 * Provider webhooks (Shopify, Stripe, Slack…). No session and no same-origin check (they come from
 * the provider's servers): the provider's signature over the raw body, with the connection's own
 * secret, is the proof (app-setup.ts keeps the body raw, at most 256 KB).
 */
@Controller('public/connector-webhooks')
export class HubWebhookController {
  constructor(@Inject(HubSyncService) private readonly sync: HubSyncService) {}

  @Public()
  @Post(':connectionId')
  @HttpCode(200)
  receive(@Param('connectionId') connectionId: string, @Req() request: Request) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const header = (name: string) => {
      const value = request.headers[name.toLowerCase()];
      return Array.isArray(value) ? value[0] : value;
    };
    return this.sync.receiveWebhook(connectionId, raw, header, {
      method: 'POST',
      path: request.originalUrl.split('?')[0]!,
      contentType: (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(),
      clientIp: header(CLIENT_IP_HEADER) ?? null,
    });
  }
}
