import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { MessagingEventsService } from './messaging-events.service.js';
import { WhatsAppNumbersService } from './whatsapp-numbers.service.js';
import { WhatsAppTemplatesService } from './whatsapp-templates.service.js';
import { mocksAllowed } from '../../mocks.js';

/**
 * M07-01: WhatsApp numbers (Settings › Channels › WhatsApp). channels:view reads every number of the
 * brands a person may see with its health (never a token); integrations:manage connects (embedded
 * signup), makes a number the brand's default, disconnects and runs "Check now".
 * M07-02: WhatsApp templates at Meta, on the template page. content:view reads the submissions;
 * content:edit submits, syncs and asks the AI for the category.
 */
@Controller()
export class WhatsAppController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WhatsAppNumbersService) private readonly numbers: WhatsAppNumbersService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(MessagingEventsService) private readonly events: MessagingEventsService,
  ) {}

  // ------------------------------------------------------------ numbers

  @Get('messaging/whatsapp/numbers')
  @RequirePermission('channels:view')
  numbersList(@CurrentCompany() company: CompanyContext) {
    return this.numbers.list(company);
  }

  @Post('messaging/whatsapp/signup')
  @RequirePermission('integrations:manage')
  async signup(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.numbers.startSignup(company, body, await this.country(company), mocksAllowed(this.config));
  }

  @Post('messaging/whatsapp/signup/live')
  @RequirePermission('integrations:manage')
  liveSignup(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.numbers.liveSignup(company, body);
  }

  @Post('messaging/whatsapp/signup/:id/verify')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  verify(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.numbers.verifySignup(company, id, body);
  }

  @Post('messaging/whatsapp/numbers/:id/default')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  makeDefault(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.numbers.makeDefault(company, id);
  }

  @Post('messaging/whatsapp/numbers/:id/disconnect')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  disconnect(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.numbers.disconnect(company, id);
  }

  @Post('messaging/whatsapp/numbers/:id/check')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  check(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.numbers.check(company, id);
  }

  /** This computer only: the mock "Meta" changes the number's quality rating or display name review (by webhook). */
  @Post('messaging/whatsapp/numbers/:id/simulate')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  async simulateNumber(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    await this.events.simulateNumber(company, id, body);
    return this.numbers.one(company, id);
  }

  /** Replies that came in on a brand's WhatsApp (kept for the shared inbox, M07-04). */
  @Get('messaging/channels/:brandId/whatsapp/replies')
  @RequirePermission('channels:view')
  async replies(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return { items: await this.events.recentReplies(company, brandId, company.permissions.includes('contacts:view')) };
  }

  // ------------------------------------------------------------ templates at Meta

  /** The brand's submitted templates (the test-send picker). */
  @Get('messaging/whatsapp/templates')
  @RequirePermission('channels:view')
  brandTemplates(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId: string | undefined) {
    return this.templates.forBrand(company, brandId ?? '');
  }

  @Post('messaging/whatsapp/templates/:submissionId/simulate')
  @RequirePermission('content:edit')
  @HttpCode(200)
  simulateTemplate(@CurrentCompany() company: CompanyContext, @Param('submissionId') submissionId: string, @Body() body: unknown) {
    return this.templates.simulate(company, submissionId, body, (configId, raw, headers) => this.events.receive(configId, raw, headers, null));
  }

  @Get('templates/:id/whatsapp')
  @RequirePermission('content:view')
  forTemplate(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.templates.forItem(company, id);
  }

  @Post('templates/:id/whatsapp/submit')
  @RequirePermission('content:edit')
  @HttpCode(200)
  submit(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.templates.submit(company, id, body);
  }

  @Post('templates/:id/whatsapp/sync')
  @RequirePermission('content:edit')
  @HttpCode(200)
  sync(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.templates.sync(company, id);
  }

  @Post('templates/:id/whatsapp/category-suggestion')
  @RequirePermission('content:edit')
  @HttpCode(200)
  suggestCategory(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.templates.suggestCategory(company, id);
  }

  private country(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country);
  }
}
