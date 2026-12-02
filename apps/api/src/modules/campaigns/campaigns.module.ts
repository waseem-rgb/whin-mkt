import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { PlanningModule } from '../planning/planning.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { ActivitiesController, CalendarController } from './activities.controller.js';
import { ActivitiesService } from './activities.service.js';
import { CampaignApprovalType } from './campaign-approval.js';
import { CampaignsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';

/** M04-01, M04-04, M04-06: campaigns, their approval and the campaign list. M04-02: activities. M04-03: the calendar. */
@Module({
  imports: [CountryPacksModule, IdentityModule, InboxModule, PlanningModule, SegmentsModule, SpendModule],
  controllers: [CampaignsController, ActivitiesController, CalendarController],
  providers: [CampaignsService, CampaignApprovalType, ActivitiesService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
