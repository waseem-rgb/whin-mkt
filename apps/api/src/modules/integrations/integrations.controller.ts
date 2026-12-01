import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, requireOwner } from '../identity/session-context.js';
import { isSystem, type System } from './link-types.js';
import { type ConnectionView, type InboxEvent, IntegrationsService, type SyncResult, type TestResult } from './integrations.service.js';
import { SIGNATURE_HEADER } from './webhook-signature.js';

function systemOf(value: string): System {
  if (!isSystem(value)) throw ApiError.notFound();
  return value;
}

/**
 * M00-10: Settings → Integrations. Every member may see the links and their sync status (keys are
 * shown as their last 4 characters only); only an owner may change, test or sync them.
 */
@Controller('integrations')
export class IntegrationsController {
  constructor(@Inject(IntegrationsService) private readonly integrations: IntegrationsService) {}

  @Get()
  async list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth): Promise<{ items: ConnectionView[] }> {
    return { items: await this.integrations.list(company.tenantId, auth.user.language) };
  }

  @Get(':system')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<ConnectionView> {
    return this.integrations.get(company.tenantId, systemOf(system), auth.user.language);
  }

  @Put(':system')
  save(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string, @Body() body: unknown): Promise<ConnectionView> {
    const target = systemOf(system);
    requireOwner(company); // M00-05: permission integrations:manage
    return this.integrations.save(company.tenantId, company.userId, target, this.integrations.connectionInput(body), auth.user.language);
  }

  @Post(':system/test')
  @HttpCode(200)
  test(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<TestResult> {
    const target = systemOf(system);
    requireOwner(company); // M00-05: permission integrations:manage
    return this.integrations.test(company.tenantId, company.userId, target, auth.user.language);
  }

  @Post(':system/sync')
  @HttpCode(200)
  sync(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('system') system: string): Promise<SyncResult> {
    const target = systemOf(system);
    requireOwner(company); // M00-05: permission integrations:manage
    return this.integrations.sync(company.tenantId, company.userId, target, auth.user.language);
  }

  @Post(':system/webhook-secret')
  @HttpCode(200)
  rollSecret(@CurrentCompany() company: CompanyContext, @Param('system') system: string): Promise<{ secret: string }> {
    const target = systemOf(system);
    requireOwner(company); // M00-05: permission integrations:manage
    return this.integrations.rollWebhookSecret(company.tenantId, company.userId, target);
  }

  @Post(':system/mock-event')
  @HttpCode(200)
  mockEvent(@CurrentCompany() company: CompanyContext, @Param('system') system: string) {
    const target = systemOf(system);
    requireOwner(company); // M00-05: permission integrations:manage
    return this.integrations.sendMockEvent(company.tenantId, target);
  }

  @Get(':system/events')
  async events(@CurrentCompany() company: CompanyContext, @Param('system') system: string): Promise<{ items: InboxEvent[] }> {
    return { items: await this.integrations.events(company.tenantId, systemOf(system)) };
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
    });
  }
}
