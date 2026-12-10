import { Module } from '@nestjs/common';
import { InsightsController } from './insights.controller.js';
import { InsightsQueryRunner } from './insights-query.js';
import { InsightsService } from './insights.service.js';

/** M25: Ask your data and insights (semantic layer, safe queries, answers, reports, briefing, alerts). */
@Module({
  controllers: [InsightsController],
  providers: [InsightsService, InsightsQueryRunner],
  exports: [InsightsService, InsightsQueryRunner],
})
export class InsightsModule {}
