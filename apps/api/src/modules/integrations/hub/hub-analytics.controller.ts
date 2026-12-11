import { Controller, Get, Inject } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../../identity/session-context.js';
import { HubAnalyticsService } from './hub-analytics.service.js';

/** M22-06: GA4's daily numbers on its connector page (integrations:view). */
@Controller('connectors')
export class HubAnalyticsController {
  constructor(@Inject(HubAnalyticsService) private readonly analytics: HubAnalyticsService) {}

  @Get('ga4/daily')
  @RequirePermission('integrations:view')
  daily(@CurrentCompany() company: CompanyContext) {
    return this.analytics.dailyRows(company);
  }
}
