import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { MmmService } from './mmm.service.js';

/**
 * M28 Attribution 2. Each route names the permission that decides it (the roles test checks every
 * role against it); services check the rest (analytics:view, company-wide only for company money).
 * Every change is audited.
 */
@Controller('attribution')
export class AttributionController {
  constructor(@Inject(MmmService) private readonly mmm: MmmService) {}

  // M28-02 marketing mix model.
  @Get('mmm')
  @RequirePermission('budget:view')
  mmmOverview(@CurrentCompany() company: CompanyContext) {
    return this.mmm.overview(company);
  }

  @Post('mmm/runs')
  @HttpCode(202)
  @RequirePermission('plan:edit')
  mmmRun(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.mmm.request(company, body);
  }

  @Get('mmm/runs/:id')
  @RequirePermission('budget:view')
  mmmGet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.mmm.get(company, id);
  }
}
