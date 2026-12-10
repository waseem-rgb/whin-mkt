import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { ProspectOutreachService } from './prospect-outreach.service.js';
import { ProspectsController } from './prospects.controller.js';
import { FINDER_CONFIG, finderConfigFor, PLACES_CLIENT, placesClientFor, ProspectsService } from './prospects.service.js';
import type { FinderConfig } from './places-provider.js';

/** M18 Lead engine. M18-01: the Google Maps business finder and prospects (WD-230); M18-02: one-to-one outreach and conversion. */
@Module({
  imports: [ContactsModule, CountryPacksModule, IdentityModule, LeadsModule],
  controllers: [ProspectsController],
  providers: [
    { provide: FINDER_CONFIG, inject: [APP_CONFIG], useFactory: (config: AppConfig) => finderConfigFor(config) },
    { provide: PLACES_CLIENT, inject: [FINDER_CONFIG], useFactory: (config: FinderConfig) => placesClientFor(config) },
    ProspectsService,
    ProspectOutreachService,
  ],
  exports: [ProspectsService],
})
export class ProspectsModule {}
