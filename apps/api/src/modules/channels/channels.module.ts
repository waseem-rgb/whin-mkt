import { Module } from '@nestjs/common';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { ChannelMessagesService } from './channel-messages.service.js';
import { ChannelProvidersService } from './channel-providers.service.js';
import { ChannelsController, ChannelWebhooksController } from './channels.controller.js';
import { RcsService } from './rcs.service.js';
import { VoiceService } from './voice.service.js';
import { MailService } from './mail.service.js';
import { PostalAddressController } from './postal.controller.js';
import { InAppController, PublicInAppController } from './inapp.controller.js';
import { InAppService } from './inapp.service.js';

/**
 * M20-05 onwards: the channels beyond email, WhatsApp, SMS and push — one set-up table, one message
 * table and one webhook ledger (channels.*), with each channel's own service (RCS here; voice and
 * direct mail next). The Live sending switch and the Send Governor come from ChannelsCoreModule.
 */
@Module({
  imports: [ComplianceModule, ContactsModule],
  controllers: [ChannelsController, ChannelWebhooksController, /* M20-10 */ PostalAddressController, /* M20-06 */ InAppController, PublicInAppController],
  providers: [ChannelProvidersService, ChannelMessagesService, RcsService, /* M20-09 */ VoiceService, /* M20-10 */ MailService, /* M20-06 */ InAppService],
  exports: [ChannelProvidersService, ChannelMessagesService],
})
export class ChannelsModule {}
