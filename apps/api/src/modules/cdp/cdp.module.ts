import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { CdpController, PublicCdpController } from './cdp.controller.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import { CdpIngestService } from './ingest.service.js';
import { CdpLookupService } from './lookup.service.js';
import { ProfileSummaryController } from './profile-summary.controller.js';
import { ProfileSummaryService } from './profile-summary.service.js';
import { SegmentConnectorService } from './segment-connector.service.js';
import { CdpSourcesService } from './sources.service.js';

/** M21: the customer data platform (Events API, identity graph, accounts, real-time segments). */
@Module({
  imports: [CountryPacksModule, ContactsModule, AiModule, IntegrationsModule],
  controllers: [CdpController, PublicCdpController, IdentityController, AccountsController, ProfileSummaryController],
  providers: [CdpSourcesService, CdpIngestService, IdentityService, AccountsService, ProfileSummaryService, CdpLookupService, SegmentConnectorService],
  exports: [CdpIngestService, IdentityService, AccountsService, CdpLookupService],
})
export class CdpModule {}
