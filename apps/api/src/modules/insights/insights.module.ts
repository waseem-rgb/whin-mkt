import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AskService } from './ask.service.js';
import { InsightsController } from './insights.controller.js';
import { InsightsQueryRunner } from './insights-query.js';
import { InsightsService } from './insights.service.js';

/** M25: Ask your data and insights (semantic layer, safe queries, answers, reports, briefing, alerts). */
@Module({
  imports: [AiModule],
  controllers: [InsightsController],
  providers: [InsightsService, InsightsQueryRunner, AskService],
  exports: [InsightsService, InsightsQueryRunner, AskService],
})
export class InsightsModule {}
