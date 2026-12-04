import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { EmailModule } from '../email/email.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { TrackingModule } from '../tracking/tracking.module.js';
import { LoyaltyController, PublicReferralsController } from './loyalty.controller.js';
import { LoyaltyEngine } from './loyalty-engine.service.js';
import { LoyaltyMailService } from './loyalty-mail.service.js';
import { LoyaltyPublicService } from './loyalty-public.service.js';
import { LoyaltyWorker } from './loyalty-worker.js';
import { LoyaltyService } from './loyalty.service.js';

/**
 * M15-01 loyalty programme and points (earn rules, WHIN-MKT purchases or WHIN-Finance invoices,
 * expiry, balance on the contact), M15-02 rewards and tiers (catalogue, codes or Finance credit
 * notes, tiers with benefits, member messages) and M15-03 referral codes (code and short link per
 * member, the public referral page, rewards on the first paid purchase, fraud checks, the report).
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, EmailModule, IntegrationsModule, LeadsModule, PrivacyModule, TrackingModule],
  controllers: [LoyaltyController, PublicReferralsController],
  providers: [LoyaltyService, LoyaltyEngine, LoyaltyMailService, LoyaltyPublicService, LoyaltyWorker],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
