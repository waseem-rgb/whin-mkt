import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { CdpController, PublicCdpController } from './cdp.controller.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import { CdpIngestService } from './ingest.service.js';
import { CdpSourcesService } from './sources.service.js';

/** M21: the customer data platform (Events API, identity graph, accounts, real-time segments). */
@Module({
  imports: [CountryPacksModule, ContactsModule],
  controllers: [CdpController, PublicCdpController, IdentityController, AccountsController],
  providers: [CdpSourcesService, CdpIngestService, IdentityService, AccountsService],
  exports: [CdpIngestService, IdentityService, AccountsService],
})
export class CdpModule {}
