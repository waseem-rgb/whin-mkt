import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AskService } from './ask.service.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { ReportsService } from './reports.service.js';
import { AnomaliesService } from './anomalies.service.js';
import { BriefingService } from './briefing.service.js';
import { WhyService } from './why.service.js';
import { InsightsController } from './insights.controller.js';
import { InsightsQueryRunner } from './insights-query.js';
import { InsightsService } from './insights.service.js';

/** M25: Ask your data and insights (semantic layer, safe queries, answers, reports, briefing, alerts). */
@Module({
  imports: [AiModule, IdentityModule, InboxModule],
  controllers: [InsightsController],
  providers: [InsightsService, InsightsQueryRunner, AskService, ReportsService, AnomaliesService, BriefingService, WhyService],
  exports: [InsightsService, InsightsQueryRunner, AskService],
})
export class InsightsModule {}
