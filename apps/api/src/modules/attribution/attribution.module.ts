import { Module } from '@nestjs/common';
import { AttributionController } from './attribution.controller.js';
import { LiftService } from './lift.service.js';
import { MmmService } from './mmm.service.js';
import { SimulatorService } from './simulator.service.js';

/**
 * M28 Attribution 2: the mix model (background job), and the other measurement tools of the module.
 * M28-01's data-driven model lives with the other attribution models in AnalyticsService.
 */
@Module({
  controllers: [AttributionController],
  providers: [MmmService, SimulatorService, LiftService],
  exports: [MmmService],
})
export class AttributionModule {}
