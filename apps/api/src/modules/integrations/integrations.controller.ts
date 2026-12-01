import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { isSystem, type System } from './link-types.js';
import { type ConnectionView, type InboxEvent, IntegrationsService, type SyncResult, type TestResult } from './integrations.service.js';
import { SIGNATURE_HEADER } from './webhook-signature.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';

function systemOf(value: string): System {
  if (!isSystem(value)) throw ApiError.notFound();
  return value;
}

/**
 * M00-10: Settings → Integrations. integrations:view sees the links and their sync status (keys
 * only as their last 4 characters); integrations:manage changes, tests and syncs them (M00-05).
 */
@Controller('integrations')
export class IntegrationsController {
  constructor(@Inject(IntegrationsService) private readonly integrations: IntegrationsService) {}

  @Get()
  @RequirePermission('integrations:view')
  async list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth): Promise<{ items: ConnectionView[] }> {
    return { items: await this.integrations.list(company.tenantId, auth.user.language) };
  }

  @Get(':system')
  @RequirePermission('integrations:view')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<ConnectionView> {
    return this.integrations.get(company.tenantId, systemOf(system), auth.user.language);
  }

  @Put(':system')
  @RequirePermission('integrations:manage')
  save(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string, @Body() body: unknown): Promise<ConnectionView> {
    const target = systemOf(system);
    return this.integrations.save(company.tenantId, company.userId, target, this.integrations.connectionInput(body), auth.user.language);
  }

  @Post(':system/test')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<TestResult> {
    const target = systemOf(system);
    return this.integrations.test(company.tenantId, company.userId, target, auth.user.language);
  }

  @Post(':system/sync')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  sync(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<SyncResult> {
    const target = systemOf(system);
    return this.integrations.sync(company.tenantId, company.userId, target, auth.user.language);
  }

  @Post(':system/webhook-secret')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  rollSecret(@CurrentCompany() company: CompanyContext, @Param('system') system: string): Promise<{ secret: string }> {
    const target = systemOf(system);
    return this.integrations.rollWebhookSecret(company.tenantId, company.userId, target);
  }

  @Post(':system/mock-event')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  mockEvent(@CurrentCompany() company: CompanyContext, @Param('system') system: string) {
    const target = systemOf(system);
    return this.integrations.sendMockEvent(company.tenantId, target);
  }

  @Get(':system/events')
  @RequirePermission('integrations:view')
  async events(@CurrentCompany() company: CompanyContext, @Param('system') system: string): Promise<{ items: InboxEvent[] }> {
    // R1 CW-5: payloads only for those who may manage the connection.
    return { items: await this.integrations.events(company.tenantId, systemOf(system), company.permissions.includes('integrations:manage')) };
  }

  /**
   * Inbound webhooks from WHIN-Finance / WHIN-CRM. No session and no same-origin check (it comes
   * from another server): the HMAC signature over the raw body with the connection's secret is
   * the proof (see app-setup.ts and security/same-origin.ts for the two exemptions).
   */
  @Public()
  @Post(':system/webhooks')
  @HttpCode(200)
  webhook(@Param('system') system: string, @Query('connection') connection: string | undefined, @Req() request: Request) {
    const target = systemOf(system);
    const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new ApiError(415, 'unsupported_media_type');
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const header = (name: string) => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    return this.integrations.receiveWebhook(target, typeof connection === 'string' ? connection : undefined, raw, {
      signature: header(SIGNATURE_HEADER),
      eventId: header('whinora-event-id'),
      // Set by the API from the connection itself (client-ip.ts), never taken from the caller.
      clientIp: header(CLIENT_IP_HEADER) ?? null,
    });
  }
}
