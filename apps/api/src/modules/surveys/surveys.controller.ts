import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { SurveyPublicService } from './survey-public.service.js';
import { SurveysService } from './surveys.service.js';

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/**
 * M16-01, M16-02, M16-03: surveys. surveys:view reads (respondents' names need contacts:view, the
 * export with names contacts:export); surveys:edit creates and changes surveys (the feedback
 * segments also need segments:edit); surveys:send sends invites and runs the triggers.
 */
@Controller('surveys')
export class SurveysController {
  constructor(@Inject(SurveysService) private readonly surveys: SurveysService) {}

  @Get()
  @RequirePermission('surveys:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.surveys.overview(company);
  }

  @Post()
  @RequirePermission('surveys:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.surveys.create(company, body);
  }

  @Post('run')
  @HttpCode(200)
  @RequirePermission('surveys:send')
  run(@CurrentCompany() company: CompanyContext) {
    return this.surveys.runNow(company);
  }

  @Post('segments')
  @RequirePermission('surveys:edit')
  segments(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.surveys.feedbackSegments(company, body);
  }

  @Get('contacts/:contactId')
  @RequirePermission('contacts:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string) {
    return this.surveys.ofContact(company, contactId);
  }

  @Get(':id')
  @RequirePermission('surveys:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.surveys.get(company, id);
  }

  @Put(':id')
  @RequirePermission('surveys:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.surveys.update(company, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('surveys:edit')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.surveys.setStatus(company, id, body);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermission('surveys:send')
  send(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.surveys.send(company, id, body);
  }

  @Get(':id/responses')
  @RequirePermission('surveys:view')
  responses(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.surveys.responses(company, id, query);
  }

  @Get(':id/export')
  @RequirePermission('surveys:view')
  async export(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.surveys.export(company, id);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Post(':id/themes')
  @HttpCode(200)
  // The AI summary: agents:use on the route, surveys:view checked in the service.
  @RequirePermission('agents:use')
  themes(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.surveys.themes(company, id, body, auth.user.language);
  }
}

/** M16: the public survey page /s/<token>. No sign-in: the token names the survey. */
@Controller('public/surveys')
export class PublicSurveysController {
  constructor(
    @Inject(SurveyPublicService) private readonly surveys: SurveyPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get(':token')
  @Public()
  async page(@Req() request: Request, @Param('token') token: string, @Query('lang') lang?: string) {
    await checkLimits(this.database.pool, [{ key: `survey-view:ip:${clientIp(request) ?? 'unknown'}`, max: 300, seconds: 10 * 60 }]);
    return this.surveys.page(token, lang);
  }

  @Post(':token/answer')
  @HttpCode(200)
  @Public()
  async answer(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    const language = (body as { language?: unknown } | null)?.language;
    if (language === 'en' || language === 'ar' || language === 'hi') request.headers['accept-language'] = language;
    // Per link and per address: a person answers once or twice; a flood stops here.
    await checkLimits(this.database.pool, [
      { key: `survey-answer:token:${String(token).slice(0, 43)}`, max: 20, seconds: 60 * 60 },
      { key: `survey-answer:ip:${clientIp(request) ?? 'unknown'}`, max: 30, seconds: 10 * 60 },
    ]);
    return this.surveys.answer(token, body);
  }
}
