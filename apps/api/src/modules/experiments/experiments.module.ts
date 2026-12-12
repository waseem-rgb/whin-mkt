import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { EmailModule } from '../email/email.module.js';
import { JourneysModule } from '../journeys/journeys.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PagesModule } from '../pages/pages.module.js';
import { PersonalModule } from '../personal/personal.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AbDeliveryService } from './ab-delivery.service.js';
import { PublicAbController } from './experiments.controller.js';
import { ExperimentsStatsController } from './experiments-stats.controller.js';
import { ExperimentsHoldoutsController } from './experiments-holdouts.controller.js';
import { ExperimentsIdeasController } from './experiments-ideas.controller.js';
import { TestIdeasService } from './ideas.service.js';
import { AiModule } from '../ai/ai.module.js';
import { ExperimentsTestsController } from './experiments-tests.controller.js';
import { HoldoutsService } from './holdouts.service.js';
import { ExperimentTestsService } from './tests.service.js';

/**
 * M27 Experimentation 2. M27-01: real A/B sends — the campaigns' A/B tests reach people through the
 * existing send paths (the Compliance guard and the Send Governor per person) and are measured.
 * M27-02: journey, page and offer tests and the list of every test (tests.service.ts).
 * M27-03: the sample-size calculator (the statistics themselves are in stats-rules.ts).
 * M27-06: AI test ideas (ideas.service.ts; suggestions only).
 * M27-05: always-on holdout groups (holdouts.service.ts; the Compliance guard holds their people out).
 */
@Module({
  imports: [AiModule, CampaignsModule, ContactsModule, EmailModule, JourneysModule, MessagingModule, PagesModule, PersonalModule, PrivacyModule, SegmentsModule],
  controllers: [PublicAbController, ExperimentsStatsController, ExperimentsTestsController, ExperimentsHoldoutsController, ExperimentsIdeasController],
  providers: [AbDeliveryService, ExperimentTestsService, HoldoutsService, TestIdeasService],
  exports: [AbDeliveryService],
})
export class ExperimentsModule {}
