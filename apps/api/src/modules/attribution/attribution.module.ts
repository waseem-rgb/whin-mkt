import { Module } from '@nestjs/common';
import { AttributionController } from './attribution.controller.js';
import { MmmService } from './mmm.service.js';

/**
 * M28 Attribution 2: the mix model (background job), and the other measurement tools of the module.
 * M28-01's data-driven model lives with the other attribution models in AnalyticsService.
 */
@Module({
  controllers: [AttributionController],
  providers: [MmmService],
  exports: [MmmService],
})
export class AttributionModule {}
