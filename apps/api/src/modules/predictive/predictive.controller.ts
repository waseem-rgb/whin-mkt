import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { LookalikesService } from './lookalikes.service.js';
import { PredictiveService } from './predictive.service.js';

/**
 * M24 Predictive 2: scores:view reads the value models (with their holdout figures or why they
 * refused) and a person's values; scores:train recomputes now. Top people need contacts:view too.
 */
@Controller('predictions')
export class PredictionsController {
  constructor(
    @Inject(PredictiveService) private readonly predictive: PredictiveService,
    @Inject(LookalikesService) private readonly lookalikes: LookalikesService,
  ) {}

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

  // M24-03 lookalike audiences: segments:edit here, scores:view in the service.
  @Get('lookalikes')
  @RequirePermission('segments:edit')
  listLookalikes(@CurrentCompany() company: CompanyContext) {
    return this.lookalikes.list(company);
  }

  @Post('lookalikes')
  @RequirePermission('segments:edit')
  createLookalike(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.lookalikes.create(company, body);
  }

  @Get('lookalikes/:id')
  @RequirePermission('segments:edit')
  getLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.get(company, id);
  }

  @Post('lookalikes/:id/refresh')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  refreshLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.refresh(company, id);
  }

  @Delete('lookalikes/:id')
  @HttpCode(204)
  @RequirePermission('segments:edit')
  removeLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.remove(company, id);
  }
}
