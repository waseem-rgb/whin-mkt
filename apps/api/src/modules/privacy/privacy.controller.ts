import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { InboundKeywordsService } from './inbound-keywords.service.js';
import { PreferencesService } from './preferences.service.js';
import { RightsRequestsService } from './requests.service.js';

/** M01-05: rights requests (privacy:manage) and the owner's STOP-keyword test form (M01-08). */
@Controller('privacy')
export class PrivacyController {
  constructor(
    @Inject(RightsRequestsService) private readonly requests: RightsRequestsService,
    @Inject(InboundKeywordsService) private readonly keywords: InboundKeywordsService,
  ) {}

  @Get('requests')
  @RequirePermission('privacy:manage')
  list(@CurrentCompany() company: CompanyContext, @Query('status') status?: string, @Query('contactId') contactId?: string) {
    return this.requests.list(company, { status, contactId });
  }

  @Post('requests')
  @RequirePermission('privacy:manage')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.requests.create(company, body);
  }

  @Get('requests/:id')
  @RequirePermission('privacy:manage')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.requests.get(company, id);
  }

  /** { status: in_progress | completed | rejected, outcome? } */
  @Post('requests/:id/status')
  @HttpCode(200)
  @RequirePermission('privacy:manage')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.requests.setStatus(company, id, body);
  }

  /** Objection or withdrawal: records it for every purpose and completes the request. */
  @Post('requests/:id/apply-consent')
  @HttpCode(200)
  @RequirePermission('privacy:manage')
  applyConsent(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.requests.applyConsent(company, id);
  }

  /** { confirm: "ERASE" } */
  @Post('requests/:id/erase')
  @HttpCode(200)
  @RequirePermission('privacy:manage')
  erase(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.requests.erase(company, id, body);
  }

  /** The person's data: ?format=json|pdf (a download). */
  @Get('requests/:id/export')
  @RequirePermission('privacy:manage')
  async export(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('format') format: string, @Res() response: Response) {
    const file = await this.requests.export(company, id, format);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    response.send(file.body);
  }

  /** Owners and Marketing managers (integrations:manage): try an inbound WhatsApp / SMS message by hand (M07 will call the service). */
  @Post('inbound-test')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  inboundTest(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.keywords.handle({ tenantId: company.tenantId, ...this.keywords.checkBody(body) });
  }
}

/** M01-08: staff get or revoke a contact's preference link (contacts:edit). */
@Controller('contacts/:id/preference-link')
export class PreferenceLinkController {
  constructor(@Inject(PreferencesService) private readonly preferences: PreferencesService) {}

  @Get()
  @RequirePermission('contacts:edit')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('brand') brand?: string) {
    return this.preferences.linkFor(company, id, brand || undefined);
  }

  @Post('revoke')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  revoke(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.preferences.revoke(company, id);
  }
}

/** M01-08: the public preference centre and one-click unsubscribe (no sign-in: the link is the key). */
@Controller('public')
export class PublicPreferencesController {
  constructor(
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
    @Inject(RightsRequestsService) private readonly requests: RightsRequestsService,
  ) {}

  @Get('preferences/:token')
  @Public()
  page(@Param('token') token: string, @Query('lang') lang?: string) {
    return this.preferences.publicPage(token, lang);
  }

  /** { purposes: { email: true|false, … } } or { unsubscribeAll: true }, language? */
  @Post('preferences/:token')
  @HttpCode(200)
  @Public()
  save(@Param('token') token: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    return this.preferences.save(token, body, userAgent);
  }

  /** "Request my data" / "Delete my data": { type: access | erasure } → a rights request (verified by the link). */
  @Post('preferences/:token/requests')
  @HttpCode(201)
  @Public()
  async request(@Param('token') token: string, @Body() body: unknown) {
    const { type } = objectWithOnly(body, ['type']);
    if (type !== 'access' && type !== 'erasure') throw ApiError.invalidFields([{ field: 'type', code: 'invalid_choice' }]);
    const tenantId = await this.preferences.withToken(token, async (client, found) => {
      await this.requests.createIn(client, { contactId: found.contactId, type, receivedVia: 'preference_page', details: null, recordedBy: null });
      return found.tenantId;
    });
    await this.requests.raiseDue(tenantId);
    return { received: true };
  }

  /** RFC 8058 one-click (List-Unsubscribe-Post): no same-origin check, any body; withdraws email consent. */
  @Post('unsubscribe/:token')
  @HttpCode(200)
  @Public()
  oneClick(@Param('token') token: string, @Headers('user-agent') userAgent?: string) {
    return this.preferences.oneClick(token, userAgent);
  }
}
