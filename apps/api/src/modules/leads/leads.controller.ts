import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { FormsPublicService } from './forms-public.service.js';
import { FormsService } from './forms.service.js';
import { ScoringWeightsSuggestions } from './scoring-weights.js';
import { ScoringService } from './scoring.service.js';

/**
 * M08-01: forms (the Forms app). content:view reads forms and their answers (masked without
 * contacts:view); content:edit makes, changes, publishes and pauses them. Agency: their brands only.
 */
@Controller('forms')
export class FormsController {
  constructor(@Inject(FormsService) private readonly forms: FormsService) {}

  @Get('options')
  @RequirePermission('content:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.forms.options(company);
  }

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.forms.list(company);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.forms.create(company, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.forms.get(company, id);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.forms.update(company, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('content:edit')
  publish(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.forms.publish(company, id);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.forms.setStatus(company, id, body);
  }

  @Get(':id/submissions')
  @RequirePermission('content:view')
  submissions(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.forms.submissions(company, id, query);
  }

  @Get(':id/submissions.csv')
  @RequirePermission('content:view')
  async exportCsv(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.forms.exportCsv(company, id);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }
}

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/** M08-01: the public form (hosted page and embed). No sign-in: the public key names the form. */
@Controller('public/forms')
export class PublicFormsController {
  constructor(
    @Inject(FormsPublicService) private readonly forms: FormsPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get(':key')
  @Public()
  async form(@Req() request: Request, @Param('key') key: string, @Query('lang') lang?: string) {
    await checkLimits(this.database.pool, [{ key: `form-view:ip:${clientIp(request) ?? 'unknown'}`, max: 300, seconds: 10 * 60 }]);
    return this.forms.form(key, lang);
  }

  @Post(':key/submit')
  @HttpCode(201)
  @Public()
  async submit(@Req() request: Request, @Param('key') key: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    const ip = clientIp(request);
    // Errors come back in the form's language, whatever the browser says.
    const language = (body as { language?: unknown } | null)?.language;
    if (language === 'en' || language === 'ar' || language === 'hi') request.headers['accept-language'] = language;
    // Per address and per form (WD-64): a person sends a few; a flood stops here.
    await checkLimits(this.database.pool, [
      { key: `form-submit:form:${String(key).slice(0, 48)}`, max: 300, seconds: 10 * 60 },
      { key: `form-submit:ip:${ip ?? 'unknown'}`, max: 20, seconds: 10 * 60 },
    ]);
    return this.forms.submit(key, body, { ip, userAgent: userAgent ?? null });
  }
}

/** M08-01: the emailed double opt-in link (the page posts it when the person presses "Confirm"). */
@Controller('public/form-confirm')
export class PublicFormConfirmController {
  constructor(
    @Inject(FormsPublicService) private readonly forms: FormsPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Post(':token')
  @HttpCode(200)
  @Public()
  async confirm(@Req() request: Request, @Param('token') token: string, @Headers('user-agent') userAgent?: string) {
    const ip = clientIp(request);
    await checkLimits(this.database.pool, [{ key: `form-confirm:ip:${ip ?? 'unknown'}`, max: 30, seconds: 15 * 60 }]);
    return this.forms.confirm(token, { ip, userAgent: userAgent ?? null });
  }
}

/**
 * M08-04: lead scoring (Settings › Lead scoring). campaigns:view reads the models (Viewer included:
 * no personal data); company:edit changes them and asks the Lead agent for weights.
 */
@Controller('scoring')
export class ScoringController {
  constructor(@Inject(ScoringService) private readonly scoring: ScoringService) {}

  @Get('models')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.scoring.list(company);
  }

  @Post('models')
  @RequirePermission('company:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.scoring.create(company, body);
  }

  @Get('models/:id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.scoring.get(company, id);
  }

  @Put('models/:id')
  @RequirePermission('company:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.scoring.update(company, id, body);
  }

  @Post('models/:id/recompute')
  @HttpCode(200)
  @RequirePermission('company:edit')
  recompute(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.scoring.recomputeNow(company, id);
  }
}

/** M08-04: a contact's score and its history (the contact page). */
@Controller('contacts')
export class ContactScoreController {
  constructor(@Inject(ScoringService) private readonly scoring: ScoringService) {}

  @Get(':id/score')
  @RequirePermission('contacts:view')
  score(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.scoring.forContact(company, id);
  }
}

/** M08-04: the "Suggest weights" AI chip (decisions go through /v1/ai/suggestions/:id/…). */
@Controller('ai/suggestions')
export class ScoringWeightsController {
  constructor(@Inject(ScoringWeightsSuggestions) private readonly weights: ScoringWeightsSuggestions) {}

  @Post('scoring-weights')
  @HttpCode(200)
  @RequirePermission('company:edit')
  suggest(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.weights.suggest(company, body);
  }
}
