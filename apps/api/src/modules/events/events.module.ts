import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { EmailModule } from '../email/email.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { CheckInService } from './checkin.service.js';
import { EventMailService } from './event-mail.service.js';
import { EventsController, PublicEventsController, PublicEventTicketsController } from './events.controller.js';
import { EventsPublicService } from './events-public.service.js';
import { EventsService } from './events.service.js';

/**
 * M14-01 events and registration (in-person, online, hybrid; the hosted page /e/<key> with the M08
 * form rules, consent and spam checks; the lead intake; capacity and a waitlist that moves up by
 * itself; calendar invites) and M14-03 QR check-in (signed tickets, staff per event, the offline
 * check-in app's roster and sync, walk-ins, live attendance). Emails go through the email sending
 * gate (transactional) of the event's brand.
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, EmailModule, IdentityModule, LeadsModule],
  controllers: [EventsController, PublicEventsController, PublicEventTicketsController],
  providers: [EventsService, EventsPublicService, EventMailService, CheckInService],
  exports: [EventsService],
})
export class EventsModule {}
