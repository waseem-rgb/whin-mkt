import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import type { ContactLanguage } from '../contacts/contact-input.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ProspectOutreachService } from './prospect-outreach.service.js';
import { ProspectsService } from './prospects.service.js';

/**
 * M18-01 (WD-230): the Google Maps business finder and saved prospects. campaigns:view reads
 * (Viewer included; Agency: their brands only); campaigns:edit searches, saves and removes.
 */
@Controller('prospects')
export class ProspectsController {
  constructor(
    @Inject(ProspectsService) private readonly prospects: ProspectsService,
    @Inject(ProspectOutreachService) private readonly outreach: ProspectOutreachService,
  ) {}

  @Get('finder')
  @RequirePermission('campaigns:view')
  status(@CurrentCompany() company: CompanyContext) {
    return this.prospects.status(company);
  }

  @Post('search')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  search(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.prospects.search(company, auth.user.language, body);
  }

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.prospects.list(company, auth.user.language, query);
  }

  @Post()
  @RequirePermission('campaigns:edit')
  save(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.prospects.save(company, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('campaigns:edit')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.prospects.remove(company, id);
  }

  // M18-02: one prospect, worked one at a time (no bulk actions).
  @Get(':id')
  @RequirePermission('campaigns:view')
  detail(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.outreach.detail(company, id, auth.user.language as ContactLanguage);
  }

  @Patch(':id')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.outreach.update(company, id, body);
  }

  @Post(':id/calls')
  @RequirePermission('campaigns:edit')
  logCall(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.outreach.logCall(company, id, body, auth.user.language as ContactLanguage);
  }

  @Post(':id/invite')
  @RequirePermission('campaigns:edit')
  invite(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.outreach.invite(company, id, body);
  }

  @Post(':id/convert')
  @RequirePermission('campaigns:edit')
  convert(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.outreach.convert(company, id, body, auth.user.language as ContactLanguage);
  }
}
