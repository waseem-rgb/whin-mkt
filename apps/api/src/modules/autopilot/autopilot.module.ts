import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { EmailModule } from '../email/email.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AutopilotController, ScoresController, SendTimesController } from './autopilot.controller.js';
import { AutopilotService } from './autopilot.service.js';
import { AutopilotWorker } from './autopilot-worker.js';
import { ScoresService } from './scores.service.js';

/**
 * M17-01 Autopilot mode (the mode, the weekly agent plan in the Inbox, approve / edit / skip / undo,
 * the kill switch, the weekly outcome report), M17-02 send-time optimisation (SendTimesService
 * lives in EmailModule, which the dispatcher needs; shown here) and M17-03 predictive lead and
 * churn scores (models, scores with reasons, segments by score, monthly retrain and drift check).
 */
@Module({
  imports: [AiModule, CountryPacksModule, EmailModule, InboxModule, SegmentsModule],
  controllers: [AutopilotController, SendTimesController, ScoresController],
  providers: [AutopilotService, ScoresService, AutopilotWorker],
  exports: [AutopilotService, ScoresService],
})
export class AutopilotModule {}
