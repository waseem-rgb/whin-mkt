import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { GoalProgressService } from './goal-progress.js';
import { PlanApprovalType } from './plan-approval.js';
import { PlansController } from './plans.controller.js';
import { PlansService } from './plans.service.js';

/**
 * M03-01, M03-02: marketing plans, goals and budget split. M03-03/04 (spend), M04 (campaigns on
 * budget lines), M08 (lead stages) and M10 (revenue) use GoalProgressService.use()/useSpend().
 */
@Module({
  imports: [IdentityModule, InboxModule, CountryPacksModule],
  controllers: [PlansController],
  providers: [PlansService, GoalProgressService, PlanApprovalType],
  exports: [PlansService, GoalProgressService],
})
export class PlanningModule {}
