import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { EmailModule } from '../email/email.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { SurveyPublicService } from './survey-public.service.js';
import { SurveySenderService } from './survey-sender.service.js';
import { SurveyWorker } from './survey-worker.js';
import { PublicSurveysController, SurveysController } from './surveys.controller.js';
import { SurveysService } from './surveys.service.js';

/**
 * M16-01 NPS and CSAT surveys (templates in EN/AR/HI, after a delivery or every quarter, by email or
 * WhatsApp, throttled per contact, the answer on the contact), M16-02 the survey builder (question
 * types and show-if logic, the hosted link and embed, anonymous surveys, CSV export) and M16-03
 * feedback to segments and CRM (promoter / passive / detractor segments, a task for detractors, a
 * referral invite for promoters, the AI theme summary).
 */
@Module({
  imports: [AiModule, ContactsModule, EmailModule, MessagingModule, PrivacyModule, SegmentsModule],
  controllers: [SurveysController, PublicSurveysController],
  providers: [SurveysService, SurveySenderService, SurveyPublicService, SurveyWorker],
  exports: [SurveysService],
})
export class SurveysModule {}
