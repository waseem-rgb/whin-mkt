import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ChannelsCoreModule } from '../channels/channels-core.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { TrackingModule } from '../tracking/tracking.module.js';
import { SocialController, SocialWebhookController } from './social.controller.js';
import { SocialInboxService } from './social-inbox.service.js';
import { SocialListeningService } from './social-listening.service.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialPostsService } from './social-posts.service.js';
import { SocialPublisher } from './social-publisher.js';

/**
 * M12-01 connected social accounts (OAuth per network through each network's mock, sealed tokens,
 * expiry alerts, who may post) and M12-02 the post scheduler (one post, a version per network,
 * best time, approval in the Inbox, the publisher with retries; posts on the marketing calendar).
 * M12-03 the unified social inbox (comments, direct messages, mentions; answers through an outbox;
 * AI drafts; leads through the built-in pipeline or WHIN-CRM) and M12-04 listening (keywords,
 * mentions with sentiment, spike alerts, the weekly summary).
 */
@Module({
  imports: [AiModule, /* M20-07 */ ChannelsCoreModule, CountryPacksModule, InboxModule, MessagingModule, TrackingModule],
  controllers: [SocialController, SocialWebhookController],
  providers: [SocialAccountsService, SocialPostsService, SocialPublisher, SocialInboxService, SocialListeningService],
  exports: [SocialAccountsService, SocialPostsService, SocialPublisher, SocialInboxService, SocialListeningService],
})
export class SocialModule {}
