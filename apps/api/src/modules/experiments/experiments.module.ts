import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { EmailModule } from '../email/email.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AbDeliveryService } from './ab-delivery.service.js';
import { PublicAbController } from './experiments.controller.js';
import { ExperimentsStatsController } from './experiments-stats.controller.js';

/**
 * M27 Experimentation 2. M27-01: real A/B sends — the campaigns' A/B tests reach people through the
 * existing send paths (the Compliance guard and the Send Governor per person) and are measured.
 * M27-03: the sample-size calculator (the statistics themselves are in stats-rules.ts).
 */
@Module({
  imports: [CampaignsModule, ContactsModule, EmailModule, MessagingModule, PrivacyModule, SegmentsModule],
  controllers: [PublicAbController, ExperimentsStatsController],
  providers: [AbDeliveryService],
  exports: [AbDeliveryService],
})
export class ExperimentsModule {}
