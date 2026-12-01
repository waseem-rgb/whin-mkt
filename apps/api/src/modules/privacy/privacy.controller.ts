import { createHash } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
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

  /** MF-4: staff checked the identity of a person who asked from the preference page: { note }. */
  @Post('requests/:id/verify-identity')
  @HttpCode(200)
  @RequirePermission('privacy:manage')
  verifyIdentity(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.requests.verifyIdentity(company, id, body);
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

  /** "Copy preference link" on the contact page (audited, like every link handed out). */
  @Post('copy')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  copy(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    const { brandId } = objectWithOnly(body ?? {}, ['brandId']);
    return this.preferences.linkFor(company, id, typeof brandId === 'string' && brandId ? brandId : undefined);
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
    @Inject(Database) private readonly database: Database,
  ) {}

  /**
   * MF-4: every POST under /v1/public/preferences/* is limited per link and per address
   * (request-limits.ts). The link is never stored: its hash names the counter.
   */
  private async limit(request: Request, token: string, name: string, perToken: number, perAddress: number, seconds: number): Promise<void> {
    const address = request.headers[CLIENT_IP_HEADER];
    const tokenKey = createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
    await checkLimits(this.database.pool, [
      { key: `${name}:token:${tokenKey}`, max: perToken, seconds },
      { key: `${name}:ip:${typeof address === 'string' ? address : 'unknown'}`, max: perAddress, seconds },
    ]);
  }

  @Get('preferences/:token')
  @Public()
  page(@Param('token') token: string, @Query('lang') lang?: string) {
    return this.preferences.publicPage(token, lang);
  }

  /** { purposes: { email: true|false, … } } or { unsubscribeAll: true }, language? */
  @Post('preferences/:token')
  @HttpCode(200)
  @Public()
  async save(@Req() request: Request, @Param('token') token: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    await this.limit(request, token, 'pref-save', 30, 300, 15 * 60);
    return this.preferences.save(token, body, userAgent);
  }

  /**
   * "Request my data" / "Delete my data": { type: access | erasure } → a rights request that waits
   * for the person to confirm by the link emailed to the address on file (WD-25). Answers
   * { received, status: awaiting_confirmation | needs_identity_check | already_open }.
   */
  @Post('preferences/:token/requests')
  @HttpCode(201)
  @Public()
  async request(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    await this.limit(request, token, 'pref-request', 5, 60, 60 * 60);
    const { type } = objectWithOnly(body, ['type']);
    if (type !== 'access' && type !== 'erasure') throw ApiError.invalidFields([{ field: 'type', code: 'invalid_choice' }]);
    const outcome = await this.preferences.withToken(token, (client, found) => this.requests.fromPreferencePage(found.tenantId, client, found.contactId, type));
    await this.requests.sendConfirmation(outcome.email);
    return { received: true, status: outcome.result };
  }

  /** The person pressed "Confirm my request" on the page the emailed link opens. */
  @Post('privacy-confirm/:token')
  @HttpCode(200)
  @Public()
  async confirm(@Req() request: Request, @Param('token') token: string) {
    await this.limit(request, token, 'privacy-confirm', 10, 60, 15 * 60);
    return this.requests.confirmByLink(token);
  }

  /** RFC 8058 one-click (List-Unsubscribe-Post): no same-origin check, any body; withdraws email consent. */
  @Post('unsubscribe/:token')
  @HttpCode(200)
  @Public()
  oneClick(@Param('token') token: string, @Headers('user-agent') userAgent?: string) {
    return this.preferences.oneClick(token, userAgent);
  }
}
