import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { EmailModule } from '../email/email.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { CheckInService } from './checkin.service.js';
import { EventMailService } from './event-mail.service.js';
import { EventsController, PublicEventsController, PublicEventTicketsController, PublicPaymentsController } from './events.controller.js';
import { EventsWorker } from './events-worker.js';
import { FollowUpsService } from './followups.service.js';
import { PaymentsService } from './payments.service.js';
import { EventsPublicService } from './events-public.service.js';
import { EventsService } from './events.service.js';

/**
 * M14-01 events and registration (in-person, online, hybrid; the hosted page /e/<key> with the M08
 * form rules, consent and spam checks; the lead intake; capacity and a waitlist that moves up by
 * itself; calendar invites) and M14-03 QR check-in (signed tickets, staff per event, the offline
 * check-in app's roster and sync, walk-ins, live attendance). Emails go through the email sending
 * gate (transactional) of the event's brand. M14-02 tickets, promo codes and payments (the mock
 * payment gateway standalone, WHIN-Finance payment links when linked), receipts and refunds; M14-04
 * follow-ups after the event (no-shows, recording / survey emails, journey triggers, scores).
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, EmailModule, IdentityModule, IntegrationsModule, LeadsModule, PrivacyModule],
  controllers: [EventsController, PublicEventsController, PublicEventTicketsController, PublicPaymentsController],
  providers: [EventsService, EventsPublicService, EventMailService, CheckInService, PaymentsService, FollowUpsService, EventsWorker],
  exports: [EventsService],
})
export class EventsModule {}
