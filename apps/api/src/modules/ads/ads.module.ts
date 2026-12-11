import { Module } from '@nestjs/common';
import { ChannelsCoreModule } from '../channels/channels-core.module.js';
import { AiModule } from '../ai/ai.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsAudiencesService } from './ads-audiences.service.js';
import { AdsConversionsService } from './ads-conversions.service.js';
import { AdsPacingService } from './ads-pacing.service.js';
import { AdsController } from './ads.controller.js';
import { AdsJob } from './ads-job.js';
import { AdsSyncService } from './ads-sync.service.js';

/**
 * M13-01 ad accounts (Google Ads, Meta, LinkedIn through each platform's mock OAuth and an account
 * picker, sealed tokens, expiry alerts), the daily sync of campaigns with spend and results (spend
 * into the built-in spend entries of the mapped WHIN campaign) and its errors; M13-02 ad audiences
 * (hashed, consent-checked customer lists from segments, daily refresh, look-alikes, removal on
 * consent withdrawal and erasure); M13-03 offline conversions (lead, qualified, won, paid back to the
 * platforms, hashed and consent-checked, with an upload log); M13-04 ads pacing (the Ads agent's daily
 * check of daily budgets against spend caps; suggestions, changes within limits, undo).
 */
@Module({
  imports: [/* M20-08 */ ChannelsCoreModule, CountryPacksModule, InboxModule, SegmentsModule, IntegrationsModule, SpendModule, AiModule],
  controllers: [AdsController],
  providers: [AdsAccountsService, AdsSyncService, AdsAudiencesService, AdsConversionsService, AdsPacingService, AdsJob],
  exports: [AdsAccountsService, AdsSyncService, AdsAudiencesService, AdsConversionsService, AdsPacingService, AdsJob],
})
export class AdsModule {}
