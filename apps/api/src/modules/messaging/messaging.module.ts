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

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M07-09: WhatsApp and SMS providers per brand and channel (adapters in ./providers: the mock,
 * Meta Cloud API, Twilio-style SMS), the sender, rates and failover; one send path through the
 * Compliance guard (M07-08); provider webhooks → message status and STOP keywords. Broadcasts
 * (M07-03), templates (M07-02) and the inbox (M07-04) build on MessagingSendService and the adapters.
 */
@Module({
  imports: [AiModule, ComplianceModule, ContactsModule, ContentModule, PrivacyModule],
  controllers: [MessagingController, WhatsAppController],
  providers: [
    MessagingChannelsService,
    MessagingSendService,
    MessagingEventsService,
    // M07-01, M07-02: WhatsApp numbers (embedded signup, health) and templates at Meta.
    WhatsAppNumbersService,
    WhatsAppTemplatesService,
    {
      provide: MESSAGING_DELIVERY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new DefaultMessagingDelivery({ production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts }, underTests() || config.nodeEnv === 'test'),
    },
  ],
  exports: [MessagingChannelsService, MessagingSendService, WhatsAppNumbersService, WhatsAppTemplatesService],
})
export class MessagingModule {}
