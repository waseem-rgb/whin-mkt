import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsAudiencesService } from './ads-audiences.service.js';
import { AdsController } from './ads.controller.js';
import { AdsJob } from './ads-job.js';
import { AdsSyncService } from './ads-sync.service.js';

/**
 * M13-01 ad accounts (Google Ads, Meta, LinkedIn through each platform's mock OAuth and an account
 * picker, sealed tokens, expiry alerts), the daily sync of campaigns with spend and results (spend
 * into the built-in spend entries of the mapped WHIN campaign) and its errors; M13-02 ad audiences
 * (hashed, consent-checked customer lists from segments, daily refresh, look-alikes, removal on
 * consent withdrawal and erasure).
 */
@Module({
  imports: [CountryPacksModule, InboxModule, SegmentsModule],
  controllers: [AdsController],
  providers: [AdsAccountsService, AdsSyncService, AdsAudiencesService, AdsJob],
  exports: [AdsAccountsService, AdsSyncService, AdsAudiencesService, AdsJob],
})
export class AdsModule {}
