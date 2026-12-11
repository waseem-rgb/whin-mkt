import { Module } from '@nestjs/common';
import { PredictionsController } from './predictive.controller.js';
import { PredictiveService } from './predictive.service.js';

/**
 * M24 Predictive 2: lifetime value, next purchase, product affinity, discount sensitivity, best
 * channel, forecasts, lookalikes and explanations, computed in-house on the company's own data.
 */
@Module({
  controllers: [PredictionsController],
  providers: [PredictiveService],
  exports: [PredictiveService],
})
export class PredictiveModule {}
