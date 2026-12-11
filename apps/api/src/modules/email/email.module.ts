import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { ContentModule } from '../content/content.module.js';
import { PersonalModule } from '../personal/personal.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { ChannelsService } from './channels.service.js';
import { DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { DNS_RESOLVER, NoNetworkResolver, SystemResolver } from './dns.js';
import { EmailController } from './email.controller.js';
import { EmailEventsService } from './events.service.js';
import { SendingGateService } from './sending-gate.service.js';
import { SendDispatcher } from './send-dispatcher.js';
import { EmailReportsService } from './reports.service.js';
import { EmailReportsController, PublicClickController, PublicUnsubscribeController, SendsController, SuppressionsController } from './sends.controller.js';
import { SendsService } from './sends.service.js';
import { SuppressionsService } from './suppressions.service.js';
import { SendTimesService } from '../autopilot/send-times.service.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { DeliverabilityController } from './deliverability.controller.js';
import { DeliverabilityService } from './deliverability.service.js';

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M06-06, M06-01: email providers per brand (adapters in ./providers), sending domains and their DNS
 * checks, provider events → suppression list and consent ledger, and the sending gate. M06-03
 * imports this module and calls SendingGateService.check before every send.
 */
@Module({
  imports: [IdentityModule, InboxModule, ComplianceModule, ContactsModule, CountryPacksModule, ContentModule, PrivacyModule, SegmentsModule, /* M26 */ PersonalModule],
  controllers: [EmailController, SendsController, SuppressionsController, PublicUnsubscribeController, EmailReportsController, PublicClickController, /* M20-14 */ DeliverabilityController],
  providers: [
    ChannelsService,
    EmailEventsService,
    SendingGateService,
    // M20-14: rates, warm-up, reputation and the promotional pause.
    DeliverabilityService,
    // M06-03, M06-04: sends, the dispatcher, the suppression list.
    SendsService,
    SendDispatcher,
    SuppressionsService,
    // M06-05: reports, click tracking.
    EmailReportsService,
    // M17-02: send-time profiles and planning (the dispatcher uses it; the autopilot module shows it).
    SendTimesService,
    // Tests never look anything up on the network; they override this with a fake resolver.
    { provide: DNS_RESOLVER, useFactory: () => (underTests() ? new NoNetworkResolver() : new SystemResolver()) },
    {
      provide: EMAIL_DELIVERY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new DefaultEmailDelivery(config.smtpUrl, { production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts }, underTests(), config.pilotMode),
    },
  ],
  exports: [SendingGateService, ChannelsService, EmailEventsService, SendsService, SendTimesService],
})
export class EmailModule {}
