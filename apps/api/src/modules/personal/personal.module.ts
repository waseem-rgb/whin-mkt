import { Module } from '@nestjs/common';
import { BlocksService } from './blocks.service.js';
import { DecisionsService } from './decisions.service.js';
import { OffersService } from './offers.service.js';
import { PersonalController, PublicPersonalController } from './personal.controller.js';
import { PersonalSendService } from './personal-send.service.js';
import { RecoService } from './reco.service.js';

/**
 * M26 Personalisation engine: content blocks, offers, recommendations, page personalisation,
 * discount ladders and live email content, each decided per person in-house and logged with its
 * arm and time, measured against an always-on control group. The email dispatcher uses
 * PersonalSendService to fill personal variables after the Compliance guard and the Send Governor.
 */
@Module({
  controllers: [PersonalController, PublicPersonalController],
  providers: [DecisionsService, BlocksService, OffersService, RecoService, PersonalSendService],
  exports: [PersonalSendService],
})
export class PersonalModule {}
