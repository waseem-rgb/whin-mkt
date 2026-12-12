import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { MmmService } from './mmm.service.js';

/**
 * M28 Attribution 2 (analytics:view to read; each service checks the rest: money needs budget:view,
 * changes need the permission of what they change; every change is audited).
 */
@Controller('attribution')
export class AttributionController {
  constructor(@Inject(MmmService) private readonly mmm: MmmService) {}

  // M28-02 marketing mix model.
  @Get('mmm')
  @RequirePermission('analytics:view')
  mmmOverview(@CurrentCompany() company: CompanyContext) {
    return this.mmm.overview(company);
  }

  @Post('mmm/runs')
  @HttpCode(202)
  @RequirePermission('analytics:view')
  mmmRun(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.mmm.request(company, body);
  }

  @Get('mmm/runs/:id')
  @RequirePermission('analytics:view')
  mmmGet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.mmm.get(company, id);
  }
}
