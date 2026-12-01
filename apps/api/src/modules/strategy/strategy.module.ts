import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { PlanningModule } from '../planning/planning.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { PacingService } from './pacing.service.js';
import { StrategistService } from './strategist.service.js';
import { NoticesController, StrategistController } from './strategy.controller.js';

/** M03-05 the Strategist agent's plan drafts, M03-06 pacing alerts (Inbox notices, bell, suggested fixes). */
@Module({
  imports: [IdentityModule, AuditModule, InboxModule, CountryPacksModule, AiModule, PlanningModule, SpendModule],
  controllers: [StrategistController, NoticesController],
  providers: [StrategistService, PacingService],
  exports: [StrategistService, PacingService],
})
export class StrategyModule {}
