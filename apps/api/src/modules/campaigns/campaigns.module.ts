import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { PlanningModule } from '../planning/planning.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { CampaignApprovalType } from './campaign-approval.js';
import { CampaignsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';

/** M04-01, M04-04, M04-06: campaigns, their approval and the campaign list. M04-02+ add activities. */
@Module({
  imports: [IdentityModule, InboxModule, PlanningModule, SegmentsModule, SpendModule],
  controllers: [CampaignsController],
  providers: [CampaignsService, CampaignApprovalType],
  exports: [CampaignsService],
})
export class CampaignsModule {}
