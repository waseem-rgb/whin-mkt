import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { ChannelsService } from './channels.service.js';
import { DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { DNS_RESOLVER, NoNetworkResolver, SystemResolver } from './dns.js';
import { EmailController } from './email.controller.js';
import { EmailEventsService } from './events.service.js';
import { SendingGateService } from './sending-gate.service.js';

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M06-06, M06-01: email providers per brand (adapters in ./providers), sending domains and their DNS
 * checks, provider events → suppression list and consent ledger, and the sending gate. M06-03
 * imports this module and calls SendingGateService.check before every send.
 */
@Module({
  imports: [ContactsModule, CountryPacksModule],
  controllers: [EmailController],
  providers: [
    ChannelsService,
    EmailEventsService,
    SendingGateService,
    // Tests never look anything up on the network; they override this with a fake resolver.
    { provide: DNS_RESOLVER, useFactory: () => (underTests() ? new NoNetworkResolver() : new SystemResolver()) },
    {
      provide: EMAIL_DELIVERY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new DefaultEmailDelivery(config.smtpUrl, { production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts }, underTests()),
    },
  ],
  exports: [SendingGateService, ChannelsService, EmailEventsService],
})
export class EmailModule {}
