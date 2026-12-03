import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { TrackingModule } from '../tracking/tracking.module.js';
import { SocialController } from './social.controller.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialPostsService } from './social-posts.service.js';
import { SocialPublisher } from './social-publisher.js';

/**
 * M12-01 connected social accounts (OAuth per network through each network's mock, sealed tokens,
 * expiry alerts, who may post) and M12-02 the post scheduler (one post, a version per network,
 * best time, approval in the Inbox, the publisher with retries; posts on the marketing calendar).
 */
@Module({
  imports: [AiModule, CountryPacksModule, InboxModule, TrackingModule],
  controllers: [SocialController],
  providers: [SocialAccountsService, SocialPostsService, SocialPublisher],
  exports: [SocialAccountsService, SocialPostsService, SocialPublisher],
})
export class SocialModule {}
