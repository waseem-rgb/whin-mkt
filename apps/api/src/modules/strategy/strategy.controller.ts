import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { PacingService } from './pacing.service.js';
import { StrategistService } from './strategist.service.js';

/**
 * M03-05: "Draft a plan with AI" (plan:edit; the service also needs agents:use, and "Use this
 * draft" budget:edit too). Only the person who asked sees their drafts.
 */
@Controller('plans')
export class StrategistController {
  constructor(
    @Inject(StrategistService) private readonly strategist: StrategistService,
    @Inject(PacingService) private readonly pacing: PacingService,
  ) {}

  @Post('draft')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  draft(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.strategist.draft(company, auth.user.language, body);
  }

  @Get('drafts/:id')
  @RequirePermission('plan:edit')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.strategist.get(company, id);
  }

  @Post('drafts/:id/use')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  use(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.strategist.use(company, id, body);
  }

  @Post('drafts/:id/dismiss')
  @HttpCode(200)
  @RequirePermission('plan:edit')
  dismiss(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.strategist.dismiss(company, id);
  }

  /** M03-06: forecasts per line, active alerts and suggested fixes (budget:view). */
  @Get(':id/pacing')
  @RequirePermission('budget:view')
  planPacing(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pacing.planPacing(company, id);
  }
}

/** M03-06: the header bell, GET /v1/bell (active pacing alerts for people who see budgets; empty otherwise). */
@Controller('bell')
export class NoticesController {
  constructor(@Inject(PacingService) private readonly pacing: PacingService) {}

  @Get()
  @SignedInOnly()
  list(@CurrentCompany() company: CompanyContext) {
    return this.pacing.notices(company);
  }
}
