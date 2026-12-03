import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';
import { DashboardsController } from './dashboards.controller.js';
import { DashboardsService } from './dashboards.service.js';
import { HomeFiguresService } from './home-figures.service.js';
import { WeeklyReportService } from './weekly-report.service.js';

/**
 * M10-02, M10-03, M10-04: funnel, campaign ROI and attribution (reads M08-10's cohort and costs).
 * M10-01: Home figures and saved dashboards. M10-05: the Analyst agent's weekly report.
 */
@Module({
  imports: [AiModule, IdentityModule, InboxModule, LeadsModule],
  controllers: [AnalyticsController, DashboardsController],
  providers: [AnalyticsService, DashboardsService, HomeFiguresService, WeeklyReportService],
})
export class AnalyticsModule {}
