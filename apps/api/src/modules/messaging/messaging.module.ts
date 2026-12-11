import { FallbackController } from './fallback.controller.js';
import { FallbackService } from './fallback.service.js';
import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { AiModule } from '../ai/ai.module.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { ContentModule } from '../content/content.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { DefaultMessagingDelivery, MESSAGING_DELIVERY } from './delivery.js';
import { MessagingChannelsService } from './messaging-channels.service.js';
import { MessagingController } from './messaging.controller.js';
import { MessagingEventsService } from './messaging-events.service.js';
import { MessagingSendService } from './messaging-send.service.js';
import { WhatsAppController } from './whatsapp.controller.js';
import { WhatsAppNumbersService } from './whatsapp-numbers.service.js';
import { WhatsAppTemplatesService } from './whatsapp-templates.service.js';
import { BroadcastDispatcher } from './broadcast-dispatcher.js';
import { BroadcastsController } from './broadcasts.controller.js';
import { BroadcastsService } from './broadcasts.service.js';
import { DltTemplatesService } from './dlt-templates.service.js';
import { RateCardService } from './rate-card.service.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { PipelineService } from './pipeline.service.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { IdentityModule } from '../identity/identity.module.js';

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M07-09: WhatsApp and SMS providers per brand and channel (adapters in ./providers: the mock,
 * Meta Cloud API, Twilio-style SMS), the sender, rates and failover; one send path through the
 * Compliance guard (M07-08); provider webhooks → message status and STOP keywords. Broadcasts
 * (M07-03), templates (M07-02) and the inbox (M07-04) build on MessagingSendService and the adapters.
 */
@Module({
  imports: [IdentityModule, InboxModule, AiModule, ComplianceModule, ContactsModule, ContentModule, CountryPacksModule, IntegrationsModule, PrivacyModule, SegmentsModule],
  controllers: [MessagingController, WhatsAppController, BroadcastsController, ConversationsController, /* M20-12 */ FallbackController],
  providers: [
    MessagingChannelsService,
    MessagingSendService,
    MessagingEventsService,
    // M07-01, M07-02: WhatsApp numbers (embedded signup, health) and templates at Meta.
    WhatsAppNumbersService,
    WhatsAppTemplatesService,
    // M07-03, M07-05, M07-06: broadcasts, their dispatcher, the rate card, DLT registrations.
    RateCardService,
    BroadcastsService,
    BroadcastDispatcher,
    DltTemplatesService,
    // M07-04: the shared inbox (Conversations) and the built-in pipeline (or WHIN-CRM when linked).
    ConversationsService,
    PipelineService,
    // M20-12: channel fallback (rules, the job, the not-delivered-in-time loop).
    FallbackService,
    {
      provide: MESSAGING_DELIVERY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new DefaultMessagingDelivery({ production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts }, underTests() || config.nodeEnv === 'test'),
    },
  ],
  exports: [MessagingChannelsService, MessagingSendService, WhatsAppNumbersService, WhatsAppTemplatesService, BroadcastsService, BroadcastDispatcher, RateCardService, ConversationsService, /* M09-03 */ PipelineService],
})
export class MessagingModule {}
