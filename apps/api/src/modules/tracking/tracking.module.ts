import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { PagesModule } from '../pages/pages.module.js';
import { ConsentBannerService } from './consent-banner.service.js';
import { LinksService } from './links.service.js';
import { PageAnalyticsService } from './page-analytics.service.js';
import { MockLinkChecker, MockSiteCrawler } from './seo-mock-crawler.js';
import { LINK_CHECKER, SeoService, SITE_CRAWLER } from './seo.service.js';
import { SiteTrackingService } from './site-tracking.service.js';
import { PublicTrackingController, TrackingController } from './tracking.controller.js';

/**
 * M11-01 tracking with the brand's site script (page views, custom events, sessions, known visitors),
 * M11-02 the cookie consent banner, M11-03 UTM rules and short links, M11-04 page analytics and
 * M11-05 SEO checks (the crawler and link checker are mocks everywhere: no website is fetched, WD-140).
 */
@Module({
  imports: [AiModule, ContactsModule, CountryPacksModule, PagesModule],
  controllers: [TrackingController, PublicTrackingController],
  providers: [
    SiteTrackingService,
    ConsentBannerService,
    LinksService,
    PageAnalyticsService,
    SeoService,
    { provide: SITE_CRAWLER, useFactory: () => new MockSiteCrawler() },
    { provide: LINK_CHECKER, useFactory: () => new MockLinkChecker() },
  ],
  exports: [SiteTrackingService, LinksService],
})
export class TrackingModule {}
