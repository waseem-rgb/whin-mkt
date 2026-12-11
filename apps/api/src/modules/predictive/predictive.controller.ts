import { Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { PredictiveService } from './predictive.service.js';

/**
 * M24 Predictive 2: scores:view reads the value models (with their holdout figures or why they
 * refused) and a person's values; scores:train recomputes now. Top people need contacts:view too.
 */
@Controller('predictions')
export class PredictionsController {
  constructor(@Inject(PredictiveService) private readonly predictive: PredictiveService) {}

  @Get()
  @RequirePermission('scores:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.predictive.overview(company);
  }

  @Post('recompute')
  @HttpCode(200)
  @RequirePermission('scores:train')
  recompute(@CurrentCompany() company: CompanyContext) {
    return this.predictive.recompute(company);
  }

  @Get('contacts/:id')
  @RequirePermission('scores:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.predictive.ofContact(company, id);
  }
}
