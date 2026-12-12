import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { HoldoutsService } from './holdouts.service.js';

/** M27-05: always-on holdout groups (campaigns:view reads; company:edit changes, audited). */
@Controller('experiments/holdouts')
export class ExperimentsHoldoutsController {
  constructor(@Inject(HoldoutsService) private readonly holdouts: HoldoutsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.holdouts.list(company);
  }

  @Put('company')
  @RequirePermission('company:edit')
  setCompany(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.holdouts.set(company, null, body);
  }

  @Put('brands/:brandId')
  @RequirePermission('company:edit')
  setBrand(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.holdouts.set(company, brandId, body);
  }
}
