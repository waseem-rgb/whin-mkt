import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { EmailModule } from '../email/email.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { PushModule } from '../push/push.module.js';
import { JourneyActions } from './journey-actions.js';
import { JourneyDraftController, JourneyDraftService } from './journey-draft.service.js';
import { JourneyEngine } from './journey-engine.js';
import { JourneysController, PublicJourneysController } from './journeys.controller.js';
import { JourneysService } from './journeys.service.js';

/**
 * M09: journeys and automation. Wave 1: the durable engine (M09-04), triggers from the journey
 * outbox (M09-02) and the actions (M09-03), with every message through the Compliance guard.
 * Wave 2: the canvas checks (M09-01), the Journey agent's draft from a sentence (M09-05) and the
 * starter journeys per country pack (M09-06).
 */
@Module({
  imports: [AiModule, ComplianceModule, ContactsModule, CountryPacksModule, EmailModule, IdentityModule, IntegrationsModule, LeadsModule, MessagingModule, PrivacyModule, PushModule],
  controllers: [JourneyDraftController, JourneysController, PublicJourneysController],
  providers: [JourneyActions, JourneyDraftService, JourneyEngine, JourneysService],
  exports: [JourneysService, JourneyEngine],
})
export class JourneysModule {}
