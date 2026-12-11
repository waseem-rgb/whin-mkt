import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ProfileSummaryService } from './profile-summary.service.js';

/** M21-07: the AI profile summary on the contact page. contacts:view and agents:use (checked in the service too). */
@Controller('contacts')
export class ProfileSummaryController {
  constructor(@Inject(ProfileSummaryService) private readonly summaries: ProfileSummaryService) {}

  /** The cached summary in the language asked (or the reader's), or null: never calls the model. */
  @Get(':id/ai-summary')
  @RequirePermission('contacts:view')
  cached(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Query('language') language?: string) {
    return this.summaries.cached(company, id, language, auth.user.language);
  }

  /** { language?, refresh? }: the cached summary, or a new one (AI, checked; or the code's). */
  @Post(':id/ai-summary')
  @HttpCode(200)
  @RequirePermission('contacts:view')
  summary(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.summaries.summary(company, id, body, auth.user.language);
  }
}
