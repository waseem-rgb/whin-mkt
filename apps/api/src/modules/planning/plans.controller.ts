import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { PlansService } from './plans.service.js';

/**
 * M03-01, M03-02: marketing plans, goals and budget split (docs/integrations/planning.md).
 * plan:view reads; plan:edit changes plans and goals; budget:edit also needed to change lines.
 * Approval happens in the Inbox (type plan.approval, budget:approve within the approver's limits).
 */
@Controller('plans')
export class PlansController {
  constructor(@Inject(PlansService) private readonly plans: PlansService) {}

  @Get()
  @RequirePermission('plan:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.plans.list(company);
  }

  /** ?periodType=year|quarter|custom → suggested dates (fiscal year from the company), currency, tax label. */
  @Get('defaults')
  @RequirePermission('plan:edit')
  defaults(@CurrentCompany() company: CompanyContext, @Query('periodType') periodType?: string) {
    return this.plans.defaults(company, periodType);
  }

  @Post()
  @RequirePermission('plan:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.plans.create(company, body);
  }

  @Get(':id')
  @RequirePermission('plan:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.plans.get(company, id);
  }

  @Patch(':id')
  @RequirePermission('plan:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.update(company, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  submit(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.submit(company, id, body);
  }

  /** { reason? }: opens a change request on an approved (locked) plan. */
  @Post(':id/change-request')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  requestChange(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.requestChange(company, id, body);
  }

  @Post(':id/change-request/discard')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  discardChange(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.plans.discardChange(company, id);
  }

  /** { status: "closed" | "archived" } */
  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  setStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.plans.setStatus(company, id, body);
  }

  @Get(':id/history')
  @RequirePermission('plan:view')
  history(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.plans.historyOf(company, id);
  }

  @Get(':id/hierarchy')
  @RequirePermission('plan:view')
  hierarchy(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.plans.hierarchy(company, id);
  }
}
