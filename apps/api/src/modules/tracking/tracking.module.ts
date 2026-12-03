import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { PagesModule } from '../pages/pages.module.js';
import { ConsentBannerService } from './consent-banner.service.js';
import { LinksService } from './links.service.js';
import { SiteTrackingService } from './site-tracking.service.js';
import { PublicTrackingController, TrackingController } from './tracking.controller.js';

/**
 * M11-01 tracking with the brand's site script (page views, custom events, sessions, known visitors),
 * M11-02 the cookie consent banner and M11-03 UTM rules and short links.
 */
@Module({
  imports: [ContactsModule, CountryPacksModule, PagesModule],
  controllers: [TrackingController, PublicTrackingController],
  providers: [SiteTrackingService, ConsentBannerService, LinksService],
  exports: [SiteTrackingService],
})
export class TrackingModule {}
