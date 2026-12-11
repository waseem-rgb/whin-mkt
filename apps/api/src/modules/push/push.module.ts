import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { PushDispatcher } from './push-dispatcher.js';
import { DefaultPushDelivery, PUSH_DELIVERY } from './push-delivery.js';
import { PushPublicService } from './push-public.service.js';
import { PushSendsService } from './push-sends.service.js';
import { PushSettingsService } from './push-settings.service.js';
import { PublicAppPushController, PublicPushConfirmController, PublicPushController, PushController } from './push.controller.js';
import { AppPushTokensService } from './app-tokens.service.js';

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M07-07: push notifications — each brand's web push (VAPID) and FCM / APNs keys, the subscribe
 * prompt with consent (the consent ledger), pushes to a list or segment through the Compliance
 * guard, their dispatcher and report. The mock push service on this computer; web push live only
 * with PUSH_PROVIDER_LIVE=on.
 */
@Module({
  imports: [ComplianceModule, ContactsModule, IdentityModule, InboxModule, SegmentsModule],
  controllers: [PushController, PublicPushController, PublicPushConfirmController, PublicAppPushController],
  providers: [
    AppPushTokensService,
    PushSettingsService,
    PushPublicService,
    PushSendsService,
    PushDispatcher,
    {
      provide: PUSH_DELIVERY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new DefaultPushDelivery({ production: config.nodeEnv === 'production', allowPrivateHosts: config.integrationsAllowPrivateHosts }, underTests() || config.nodeEnv === 'test'),
    },
  ],
  exports: [PushSendsService, PushDispatcher, PUSH_DELIVERY, /* M09-03 */ PushSettingsService],
})
export class PushModule {}
