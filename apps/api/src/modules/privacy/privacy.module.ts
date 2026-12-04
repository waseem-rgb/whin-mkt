import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { InboundKeywordsService } from './inbound-keywords.service.js';
import { PdfRenderer } from './pdf-renderer.js';
import { PreferencesService } from './preferences.service.js';
import { PreferenceLinkController, PrivacyController, PublicPreferencesController } from './privacy.controller.js';
import { RightsRequestsService } from './requests.service.js';

/**
 * M01-08, M01-05: the preference centre, one-click unsubscribe, STOP keywords and rights requests.
 * M06 uses PreferencesService.headersFor() for List-Unsubscribe; M07 hands inbound WhatsApp / SMS
 * messages to InboundKeywordsService.handle() (docs/integrations/privacy.md).
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, IdentityModule, InboxModule],
  controllers: [PrivacyController, PreferenceLinkController, PublicPreferencesController],
  providers: [PreferencesService, InboundKeywordsService, RightsRequestsService, PdfRenderer],
  exports: [PreferencesService, InboundKeywordsService, RightsRequestsService, /* M14-02 receipts */ PdfRenderer],
})
export class PrivacyModule {}
