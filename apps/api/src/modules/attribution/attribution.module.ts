import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { AttributionController } from './attribution.controller.js';
import { CfoService } from './cfo.service.js';
import { CostsService } from './costs.service.js';
import { LiftService } from './lift.service.js';
import { MmmService } from './mmm.service.js';
import { OfflineService } from './offline.service.js';
import { OpportunitiesService } from './opportunities.service.js';
import { SimulatorService } from './simulator.service.js';

/**
 * M28 Attribution 2: the mix model (background job), and the other measurement tools of the module.
 * M28-01's data-driven model lives with the other attribution models in AnalyticsService.
 */
@Module({
  imports: [IntegrationsModule],
  controllers: [AttributionController],
  providers: [MmmService, SimulatorService, LiftService, OpportunitiesService, CostsService, OfflineService, CfoService],
  exports: [MmmService],
})
export class AttributionModule {}
