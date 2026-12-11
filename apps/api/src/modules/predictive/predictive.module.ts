import { Module } from '@nestjs/common';
import { AutopilotModule } from '../autopilot/autopilot.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AccuracyService } from './accuracy.service.js';
import { ExplainService } from './explain.service.js';
import { ForecastService } from './forecast.service.js';
import { LookalikesService } from './lookalikes.service.js';
import { PredictionsController } from './predictive.controller.js';
import { PredictiveService } from './predictive.service.js';

/**
 * M24 Predictive 2: lifetime value, next purchase, product affinity, discount sensitivity, best
 * channel, forecasts, lookalikes, explanations and accuracy, computed in-house on the company's own data.
 * Lookalikes use the M17 behaviour features (ScoresService) and save lists (SegmentsService).
 */
@Module({
  imports: [AutopilotModule, SegmentsModule],
  controllers: [PredictionsController],
  providers: [PredictiveService, LookalikesService, ForecastService, ExplainService, AccuracyService],
  exports: [PredictiveService],
})
export class PredictiveModule {}
