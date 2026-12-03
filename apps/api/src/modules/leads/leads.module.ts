import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { CAPTCHA_VERIFIER, MockCaptchaVerifier } from './form-spam.js';
import { FormsPublicService } from './forms-public.service.js';
import { FormsService } from './forms.service.js';
import { LeadIntakeService } from './lead-intake.service.js';
import { ContactScoreController, FormsController, PublicFormConfirmController, PublicFormsController, ScoringController, ScoringWeightsController } from './leads.controller.js';
import { ScoringWeightsSuggestions } from './scoring-weights.js';
import { ScoringService } from './scoring.service.js';

/**
 * M08: lead generation, capture and scoring. LeadIntakeService is the one way every lead source
 * (forms now; landing pages, pop-ups, ad lead forms, directory sites, click-to-WhatsApp later)
 * brings a lead in. M08-01 forms (builder, hosted page, embed, spam protection), M08-04 lead
 * scoring (models, scores and their history, MQL threshold, AI weights from won deals).
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, IdentityModule, IntegrationsModule, AiModule],
  controllers: [FormsController, PublicFormsController, PublicFormConfirmController, ScoringController, ContactScoreController, ScoringWeightsController],
  providers: [LeadIntakeService, FormsService, FormsPublicService, ScoringService, ScoringWeightsSuggestions, { provide: CAPTCHA_VERIFIER, useClass: MockCaptchaVerifier }],
  exports: [LeadIntakeService, ScoringService],
})
export class LeadsModule {}
