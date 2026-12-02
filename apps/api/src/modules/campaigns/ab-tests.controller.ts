import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { AbTestsService } from './ab-tests.service.js';

/**
 * M04-05: a campaign's A/B tests. campaigns:view reads; campaigns:edit creates, changes (before the
 * test starts), schedules, cancels and types in results; picking the winner also needs sends:send.
 */
@Controller('campaigns/:campaignId/ab-tests')
export class AbTestsController {
  constructor(@Inject(AbTestsService) private readonly tests: AbTestsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string) {
    return this.tests.list(company, campaignId);
  }

  @Post()
  @RequirePermission('campaigns:edit')
  create(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('campaignId') campaignId: string, @Body() body: unknown) {
    return this.tests.create(company, auth.user.language, campaignId, body);
  }

  @Patch(':testId')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('campaignId') campaignId: string, @Param('testId') testId: string, @Body() body: unknown) {
    return this.tests.update(company, auth.user.language, campaignId, testId, body);
  }

  /** { action: 'schedule' | 'unschedule' | 'cancel' } */
  @Post(':testId/status')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  move(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Param('testId') testId: string, @Body() body: unknown) {
    return this.tests.move(company, campaignId, testId, body);
  }

  /** { source: 'mock' } or { variants: [{ sent, opens, clicks, orders }] } (mock results until M06/M07). */
  @Post(':testId/results')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  results(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Param('testId') testId: string, @Body() body: unknown) {
    return this.tests.results(company, campaignId, testId, body);
  }

  /** { label: 'A' | 'B' | 'C' | 'D' } — "Pick the winner now". */
  @Post(':testId/winner')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  winner(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('campaignId') campaignId: string, @Param('testId') testId: string, @Body() body: unknown) {
    return this.tests.pickWinner(company, auth.user.language, campaignId, testId, body);
  }
}
