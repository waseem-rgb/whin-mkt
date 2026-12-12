import { Module } from '@nestjs/common';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { BlocksService } from './blocks.service.js';
import { DecisionsService } from './decisions.service.js';
import { LaddersService } from './ladders.service.js';
import { LiveService } from './live.service.js';
import { ResultsService } from './results.service.js';
import { OffersService } from './offers.service.js';
import { PageService } from './page.service.js';
import { PersonalController, PublicLiveController, PublicPersonalController } from './personal.controller.js';
import { PersonalSendService } from './personal-send.service.js';
import { RecoService } from './reco.service.js';

/**
 * M26 Personalisation engine: content blocks, offers, recommendations, page personalisation,
 * discount ladders and live email content, each decided per person in-house and logged with its
 * arm and time, measured against an always-on control group. The email dispatcher uses
 * PersonalSendService to fill personal variables after the Compliance guard and the Send Governor.
 */
@Module({
  imports: [ComplianceModule],
  controllers: [PersonalController, PublicPersonalController, PublicLiveController],
  providers: [DecisionsService, BlocksService, OffersService, RecoService, PageService, LaddersService, LiveService, ResultsService, PersonalSendService],
  exports: [PersonalSendService, /* M27-02 */ OffersService],
})
export class PersonalModule {}
