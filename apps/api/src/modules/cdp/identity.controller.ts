import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { IdentityService } from './identity.service.js';
import { CdpLookupService } from './lookup.service.js';

/**
 * M21-03 the identity graph: Audience › Possible matches and the profile's Identity card.
 * contacts:view reads; contacts:edit merges, dismisses, checks now and sets the threshold.
 */
@Controller('identity')
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CdpLookupService) private readonly lookups: CdpLookupService,
  ) {}

  /** M21-08: a person by exactly one of email, phone, userId or anonymousId (their profile summary). */
  @Get('lookup')
  @RequirePermission('contacts:view')
  lookup(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.lookups.forCompany(company, query);
  }

  @Get('matches')
  @RequirePermission('contacts:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.identity.list(company);
  }

  @Post('matches/scan')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  scan(@CurrentCompany() company: CompanyContext) {
    return this.identity.scanNow(company);
  }

  @Post('matches/:id/merge')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  merge(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.identity.merge(company, id, body);
  }

  @Post('matches/:id/dismiss')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  dismiss(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.identity.dismiss(company, id);
  }

  @Get('settings')
  @RequirePermission('contacts:view')
  settings(@CurrentCompany() company: CompanyContext) {
    return this.identity.settings(company);
  }

  @Put('settings')
  @RequirePermission('contacts:edit')
  updateSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.identity.updateSettings(company, body);
  }

  @Get('contacts/:id')
  @RequirePermission('contacts:view')
  card(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.identity.card(company, id);
  }
}
