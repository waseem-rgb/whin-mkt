import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { AccuracyService } from './accuracy.service.js';
import { ExplainService } from './explain.service.js';
import { ForecastService } from './forecast.service.js';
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
    @Inject(ForecastService) private readonly forecasts: ForecastService,
    @Inject(ExplainService) private readonly explain: ExplainService,
    @Inject(AccuracyService) private readonly accuracy: AccuracyService,
  ) {}

  @Get()
  @RequirePermission('scores:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.predictive.overview(company);
  }

  @Post('recompute')
  @HttpCode(200)
  @RequirePermission('scores:train')
  async recompute(@CurrentCompany() company: CompanyContext) {
    // M24-04: a new fit clears the cached revenue forecast.
    await this.forecasts.clear(company.tenantId);
    return this.predictive.recompute(company);
  }

  // M24-04 forecasts: the company's revenue (scores:view) and a campaign's (campaigns:view).
  @Get('forecast')
  @RequirePermission('scores:view')
  forecast(@CurrentCompany() company: CompanyContext) {
    return this.forecasts.revenue(company);
  }

  @Get('forecast/campaign')
  @RequirePermission('campaigns:view')
  campaignForecast(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.forecasts.campaign(company, query);
  }

  /** M24-07: every model's holdout figure next to its baseline, or why it refused. */
  @Get('accuracy')
  @RequirePermission('scores:view')
  accuracyOf(@CurrentCompany() company: CompanyContext) {
    return this.accuracy.list(company);
  }

  @Get('contacts/:id')
  @RequirePermission('scores:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.predictive.ofContact(company, id);
  }

  /** M24-06: why the person's scores, lifetime value and next purchase are what they are. */
  @Get('contacts/:id/why')
  @RequirePermission('scores:view')
  why(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.explain.why(company, id);
  }

  // M24-03 lookalike audiences: scores:view here, segments:edit in the service (every role with scores:view has it).
  @Get('lookalikes')
  @RequirePermission('scores:view')
  listLookalikes(@CurrentCompany() company: CompanyContext) {
    return this.lookalikes.list(company);
  }

  @Post('lookalikes')
  @RequirePermission('scores:view')
  createLookalike(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.lookalikes.create(company, body);
  }

  @Get('lookalikes/:id')
  @RequirePermission('scores:view')
  getLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.get(company, id);
  }

  @Post('lookalikes/:id/refresh')
  @HttpCode(200)
  @RequirePermission('scores:view')
  refreshLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.refresh(company, id);
  }

  @Delete('lookalikes/:id')
  @HttpCode(204)
  @RequirePermission('scores:view')
  removeLookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lookalikes.remove(company, id);
  }
}
