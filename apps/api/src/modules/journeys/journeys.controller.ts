import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { SIGNATURE_HEADER } from '../integrations/webhook-signature.js';
import { JourneysService } from './journeys.service.js';

/**
 * M09-02, M09-03, M09-04: journeys. journeys:view reads (Viewer included; contacts' names only with
 * contacts:view); journeys:edit makes and changes drafts and enrols contacts by hand; journeys:activate
 * starts, pauses, resumes, stops and changes live journeys. Agency: their brands only. Settings
 * (frequency cap, webhook allow-list) change with company:edit.
 */
@Controller('journeys')
export class JourneysController {
  constructor(@Inject(JourneysService) private readonly journeys: JourneysService) {}

  @Get()
  @RequirePermission('journeys:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.journeys.list(company);
  }

  @Get('options')
  @RequirePermission('journeys:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.journeys.options(company);
  }

  @Get('settings')
  @RequirePermission('journeys:view')
  settings(@CurrentCompany() company: CompanyContext) {
    return this.journeys.settings(company);
  }

  @Put('settings')
  @RequirePermission('company:edit')
  saveSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.journeys.saveSettings(company, body);
  }

  @Post('settings/webhook-secret')
  @HttpCode(200)
  @RequirePermission('company:edit')
  rotateWebhookSecret(@CurrentCompany() company: CompanyContext) {
    return this.journeys.rotateWebhookSecret(company);
  }

  @Post('simulate')
  @HttpCode(200)
  @RequirePermission('journeys:edit')
  simulate(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.journeys.simulate(company, body);
  }

  /** M09-06: the starter journeys of the company's country pack (journeys:view sees them; making one needs journeys:edit). */
  @Get('starters')
  @RequirePermission('journeys:view')
  starters(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query('language') language?: string) {
    return this.journeys.starters(company, (LANGUAGES as readonly unknown[]).includes(language) ? (language as Language) : auth.user.language);
  }

  @Post('starters/:key')
  @RequirePermission('journeys:edit')
  fromStarter(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('key') key: string, @Body() body: unknown) {
    return this.journeys.createFromStarter(company, key, body, auth.user.language);
  }

  @Post()
  @RequirePermission('journeys:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.journeys.create(company, body);
  }

  @Get(':id')
  @RequirePermission('journeys:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.journeys.get(company, id, query);
  }

  @Put(':id')
  @RequirePermission('journeys:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.journeys.update(company, id, body);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  activate(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.journeys.activate(company, id);
  }

  /** M09-01: is it ready to go live (the saved version, or the canvas's unsaved definition)? Changes nothing. */
  @Post(':id/check')
  @HttpCode(200)
  @RequirePermission('journeys:view')
  check(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.journeys.check(company, id, body, auth.user.language);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  pause(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.journeys.setStatus(company, id, 'pause');
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  resume(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.journeys.setStatus(company, id, 'resume');
  }

  @Post(':id/stop')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  stop(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.journeys.setStatus(company, id, 'stop');
  }

  @Post(':id/api-secret')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  rotateApiSecret(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.journeys.rotateApiSecret(company, id);
  }

  @Post(':id/test')
  @HttpCode(200)
  // A contact's own facts are read: contacts:view at the door, journeys:view in the service.
  @RequirePermission('contacts:view')
  test(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.journeys.test(company, id, body, auth.user.language);
  }

  @Get(':id/enrolments')
  @RequirePermission('journeys:view')
  enrolments(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.journeys.enrolments(company, id, query);
  }

  @Post(':id/enrolments')
  @RequirePermission('journeys:edit')
  enrol(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.journeys.enrolByHand(company, id, body);
  }

  @Get(':id/enrolments/:enrolmentId')
  @RequirePermission('journeys:view')
  enrolment(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('enrolmentId') enrolmentId: string) {
    return this.journeys.enrolment(company, id, enrolmentId);
  }

  @Post(':id/enrolments/:enrolmentId/skip-wait')
  @HttpCode(200)
  @RequirePermission('journeys:activate')
  skipWait(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('enrolmentId') enrolmentId: string) {
    return this.journeys.skipWait(company, id, enrolmentId);
  }
}

/** M09-02 (WD-100): another system enrols a contact into a live journey (signed, Idempotency-Key). */
@Controller('public/journeys')
export class PublicJourneysController {
  constructor(@Inject(JourneysService) private readonly journeys: JourneysService) {}

  @Post(':id/enrol')
  @HttpCode(200)
  @Public()
  enrol(@Param('id') id: string, @Req() request: Request, @Headers('idempotency-key') idempotencyKey?: string) {
    const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new ApiError(415, 'unsupported_media_type');
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const signature = request.headers[SIGNATURE_HEADER];
    return this.journeys.receiveApi(id, raw, { signature: Array.isArray(signature) ? signature[0] : signature, idempotencyKey });
  }
}
