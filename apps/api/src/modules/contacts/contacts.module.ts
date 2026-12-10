import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ContactEventsService } from './contact-events.service.js';
import { ConsentService } from './consent.service.js';
import { ContactsController, NoticesController, PublicNoticesController } from './contacts.controller.js';
import { ContactsService } from './contacts.service.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import { ContactProfileService } from './contact-profile.service.js';
import { NoticesService } from './notices.service.js';

/**
 * M01-01, M01-03, M01-04: contacts, consent ledger, privacy notices. M01-02: imports (CSV, Excel). Later modules import it for
 * ContactEventsService.record() (timeline), ConsentService.status() / forCompliance() (the
 * Compliance guard, segments) and NoticesService.currentNotice() (forms and pages).
 */
@Module({
  imports: [IntegrationsModule, CountryPacksModule],
  controllers: [ImportsController, ContactsController, NoticesController, PublicNoticesController],
  providers: [ImportsService, ContactsService, ContactEventsService, ConsentService, NoticesService, ContactProfileService],
  exports: [ContactsService, ContactEventsService, ConsentService, NoticesService, ContactProfileService],
})
export class ContactsModule {}
