import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { SIGNATURE_HEADER } from '../integrations/webhook-signature.js';
import { LeadAutoReplyService } from './lead-auto-reply.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';
import { LeadSourcesService } from './lead-sources.service.js';
import { LeadSummaryService } from './lead-summary.service.js';
import { ManualLeadService } from './manual-lead.service.js';
import { LeadQualityService } from './lead-quality.service.js';
import { SourcePassportsService } from './source-passports.service.js';
import { ProofQueueService } from './proof-queue.service.js';
import type { ContactLanguage } from '../contacts/contact-input.js';

/**
 * M08-05 / M08-09: the lead inbox, the pipeline board and a lead's page. campaigns:view reads
 * (Viewer included: names, emails and numbers masked without contacts:view; Agency: their brands
 * only); contacts:edit assigns, moves, logs contact and uploads CSV files; agents:use asks the Lead
 * agent for summaries; company:edit changes the pipeline settings, auto-replies and lead sources.
 */
@Controller('leads')
export class LeadInboxController {
  constructor(
    @Inject(LeadPipelineService) private readonly pipeline: LeadPipelineService,
    @Inject(LeadAutoReplyService) private readonly autoReplies: LeadAutoReplyService,
    @Inject(LeadSummaryService) private readonly summaries: LeadSummaryService,
    @Inject(LeadSourcesService) private readonly sources: LeadSourcesService,
    @Inject(ManualLeadService) private readonly manual: ManualLeadService,
    @Inject(LeadQualityService) private readonly quality: LeadQualityService,
  ) {}

  // M18-06: check a lead's quality again.
  @Post(':id/quality')
  @RequirePermission('contacts:edit')
  async recheckQuality(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    await this.quality.recheck(company, id);
    return this.pipeline.get(company, id, auth.user.language);
  }

  // M18-05: a lead added by hand, with the consent the person gave.
  @Get('manual/wording')
  @RequirePermission('contacts:edit')
  manualWording(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.manual.wording(company, query, auth.user.language as ContactLanguage);
  }

  @Post('manual')
  @RequirePermission('contacts:edit')
  addManual(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.manual.create(company, body, auth.user.language as ContactLanguage);
  }

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.pipeline.list(company, query, auth.user.language);
  }

  @Get('board')
  @RequirePermission('campaigns:view')
  board(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.pipeline.board(company, query, auth.user.language);
  }

  @Get('settings')
  @RequirePermission('campaigns:view')
  settings(@CurrentCompany() company: CompanyContext) {
    return this.pipeline.settings(company);
  }

  @Put('settings')
  @RequirePermission('company:edit')
  saveSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.pipeline.saveSettings(company, body);
  }

  @Get('auto-replies')
  @RequirePermission('campaigns:view')
  autoReplyRules(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId: string) {
    return this.autoReplies.rules(company, brandId);
  }

  @Put('auto-replies')
  @RequirePermission('company:edit')
  saveAutoReplyRules(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.autoReplies.saveRules(company, body);
  }

  @Post('assign')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  bulkAssign(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.pipeline.bulkAssign(company, body);
  }

  @Post('lines')
  @HttpCode(200)
  @RequirePermission('agents:use')
  lines(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.summaries.lines(company, body, auth.user.language);
  }

  @Post('import/preview')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  preview(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sources.preview(company, body);
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  importCsv(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sources.importCsv(company, body);
  }

  @Get(':id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.pipeline.get(company, id, auth.user.language);
  }

  @Post(':id/move')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  move(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.pipeline.move(company, id, body, auth.user.language);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  assign(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.pipeline.assign(company, id, body, auth.user.language);
  }

  @Post(':id/contacted')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  contacted(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.pipeline.logContact(company, id, body, auth.user.language);
  }

  @Post(':id/summary')
  @HttpCode(200)
  @RequirePermission('agents:use')
  summary(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.summaries.summary(company, id, body, auth.user.language);
  }

  @Post(':id/auto-reply')
  @HttpCode(200)
  @RequirePermission('sends:send')
  async autoReply(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    await this.autoReplies.sendNow(company, id);
    return this.pipeline.get(company, id, auth.user.language);
  }

  @Post(':id/crm-retry')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  crmRetry(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.pipeline.crmRetry(company, id, auth.user.language);
  }

  @Post(':id/crm-mock-status')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  crmMockStatus(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.pipeline.crmMockStatus(company, id, body, auth.user.language);
  }

  /** M08-10: the amount of a won deal (typed after "Won", or corrected). */
  @Post(':id/won-amount')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  wonAmount(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.pipeline.setWonAmount(company, id, body, auth.user.language);
  }
}

/** M08-09: the brands' webhook / Zapier / Make lead sources (Settings › Lead pipeline). */
@Controller('lead-sources')
export class LeadSourcesController {
  constructor(@Inject(LeadSourcesService) private readonly sources: LeadSourcesService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.sources.list(company);
  }

  @Post()
  @RequirePermission('company:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sources.create(company, body);
  }

  @Put(':id')
  @RequirePermission('company:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sources.update(company, id, body);
  }

  @Post(':id/roll')
  @HttpCode(200)
  @RequirePermission('company:edit')
  roll(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sources.roll(company, id);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermission('company:edit')
  test(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sources.sendTest(company, id);
  }
}

/**
 * M08-09: the public lead webhook. No session and no same-origin check (it comes from another
 * server): the signature over the raw body with the source's secret is the proof (plus the API
 * key for Zapier / Make). The same Idempotency-Key twice makes one lead.
 */
@Controller('public/lead-sources')
export class PublicLeadSourcesController {
  constructor(@Inject(LeadSourcesService) private readonly sources: LeadSourcesService) {}

  @Post(':id')
  @HttpCode(200)
  @Public()
  receive(@Param('id') id: string, @Req() request: Request, @Headers('idempotency-key') idempotencyKey?: string, @Headers('x-api-key') apiKey?: string) {
    const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new ApiError(415, 'unsupported_media_type');
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const signature = request.headers[SIGNATURE_HEADER];
    const ip = request.headers[CLIENT_IP_HEADER];
    return this.sources.receive(id, raw, { signature: Array.isArray(signature) ? signature[0] : signature, idempotencyKey, apiKey, clientIp: typeof ip === 'string' ? ip : null });
  }
}

/** M18-07 (WD-234): the quality review queue and quality per source. campaigns:view reads (masked without contacts:view); contacts:edit decides. */
@Controller('lead-quality')
export class LeadQualityController {
  constructor(@Inject(LeadQualityService) private readonly quality: LeadQualityService) {}

  @Get()
  @RequirePermission('campaigns:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.quality.overview(company);
  }

  @Post(':id/review')
  @RequirePermission('contacts:edit')
  review(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.quality.review(company, id, body);
  }
}

/** M18-03 (WD-232): the source passports. campaigns:view reads (Agency: lead counts of their brands); company:edit saves. */
@Controller('lead-passports')
export class LeadPassportsController {
  constructor(@Inject(SourcePassportsService) private readonly passports: SourcePassportsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.passports.list(company);
  }

  @Put(':source')
  @RequirePermission('company:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('source') source: string, @Body() body: unknown) {
    return this.passports.save(company, source, body);
  }
}

/** M18-04 (WD-233): leads whose consent claim came without proof. contacts:view reads (Agency: their brands); contacts:edit adds proof or dismisses. */
@Controller('lead-proofs')
export class LeadProofsController {
  constructor(@Inject(ProofQueueService) private readonly proofs: ProofQueueService) {}

  @Get()
  @RequirePermission('contacts:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.proofs.list(company, query);
  }

  @Post(':id/prove')
  @RequirePermission('contacts:edit')
  prove(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.proofs.prove(company, id, body);
  }

  @Post(':id/dismiss')
  @RequirePermission('contacts:edit')
  dismiss(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.proofs.dismiss(company, id);
  }
}
