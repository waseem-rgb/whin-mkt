import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { EmailModule } from '../email/email.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { AdLeadsController, MissedCallsController, PublicAdLeadsController, PublicMissedCallsController } from './ad-leads.controller.js';
import { AdLeadsService } from './ad-leads.service.js';
import { MissedCallsService } from './missed-calls.service.js';
import { LeadAutoReplyService } from './lead-auto-reply.service.js';
import { LeadInboxController, LeadPassportsController, LeadProofsController, LeadQualityController, LeadSourcesController, PublicLeadSourcesController } from './lead-inbox.controller.js';
import { SourcePassportsService } from './source-passports.service.js';
import { ProofQueueService } from './proof-queue.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';
import { LeadSourcesService } from './lead-sources.service.js';
import { LeadSummaryService } from './lead-summary.service.js';
import { CAPTCHA_VERIFIER, MockCaptchaVerifier } from './form-spam.js';
import { FormsPublicService } from './forms-public.service.js';
import { FormsService } from './forms.service.js';
import { LeadIntakeService } from './lead-intake.service.js';
import { ContactScoreController, FormsController, PublicFormConfirmController, PublicFormsController, ScoringController, ScoringWeightsController } from './leads.controller.js';
import { ScoringWeightsSuggestions } from './scoring-weights.js';
import { ScoringService } from './scoring.service.js';
import { LeadRoiService } from './lead-roi.service.js';
import { QualifyingService } from './qualifying.service.js';
import { LeadRoiController, PublicSiteLeadsController, QualifyingController, SiteLeadsController } from './site-leads.controller.js';
import { SiteLeadsService } from './site-leads.service.js';
import { ManualLeadService } from './manual-lead.service.js';
import { LeadQualityService } from './lead-quality.service.js';

/**
 * M08: lead generation, capture and scoring. LeadIntakeService is the one way every lead source
 * (forms now; landing pages, pop-ups, ad lead forms, directory sites, click-to-WhatsApp later)
 * brings a lead in. M08-01 forms (builder, hosted page, embed, spam protection), M08-04 lead
 * scoring (models, scores and their history, MQL threshold, AI weights from won deals). M08-05 the
 * built-in pipeline and MQL → SQL hand-off (WHIN-CRM when linked); M08-09 the lead inbox, lead
 * sources (signed webhook, Zapier / Make, CSV, WhatsApp) and the instant auto-reply.
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, IdentityModule, IntegrationsModule, AiModule, InboxModule, EmailModule, MessagingModule],
  controllers: [FormsController, PublicFormsController, PublicFormConfirmController, ScoringController, ContactScoreController, ScoringWeightsController, LeadInboxController, LeadSourcesController, PublicLeadSourcesController, /* M08-06, M08-08 */ AdLeadsController, MissedCallsController, PublicAdLeadsController, PublicMissedCallsController, /* M08-07, M08-10, M08-08 */ SiteLeadsController, PublicSiteLeadsController, LeadRoiController, QualifyingController, /* M18-03 */ LeadPassportsController, /* M18-04 */ LeadProofsController, /* M18-07 */ LeadQualityController],
  providers: [/* M18-06 */ LeadQualityService, /* M18-05 */ ManualLeadService, /* M18-03 */ SourcePassportsService, /* M18-04 */ ProofQueueService, SiteLeadsService, LeadRoiService, QualifyingService, AdLeadsService, MissedCallsService, LeadIntakeService, LeadPipelineService, LeadAutoReplyService, LeadSourcesService, LeadSummaryService, FormsService, FormsPublicService, ScoringService, ScoringWeightsSuggestions, { provide: CAPTCHA_VERIFIER, useClass: MockCaptchaVerifier }],
  exports: [/* M18-04 */ SourcePassportsService, LeadIntakeService, ScoringService, LeadPipelineService, /* M08-02 */ FormsPublicService, /* M10-02/03/04 */ LeadRoiService],
})
export class LeadsModule {}
