import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { ContentModule } from '../content/content.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { DNS_RESOLVER, NoNetworkResolver, SystemResolver } from '../email/dns.js';
import { LeadsModule } from '../leads/leads.module.js';
import { CERT_ISSUER, MockCertificateIssuer, UnavailableAcmeIssuer } from './page-domains.js';
import { PageDomainsService } from './page-domains.service.js';
import { PageRenderService } from './page-render.service.js';
import { PageDomainsController, PagesController, PopupsController, PublicPagesController } from './pages.controller.js';
import { PagesPublicService } from './pages-public.service.js';
import { PagesService } from './pages.service.js';
import { PopupsService } from './popups.service.js';

const underTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * M08-02 landing pages (builder, versions, default address and custom domains with certificates)
 * and M08-03 pop-ups with the brand's site script. Answers from forms on pages and pop-ups go
 * through the M08-01 public form and the one lead intake (source "landing_page").
 */
@Module({
  imports: [ContactsModule, ContentModule, CountryPacksModule, LeadsModule],
  controllers: [PagesController, PageDomainsController, PopupsController, PublicPagesController],
  providers: [
    PageRenderService,
    PagesService,
    PageDomainsService,
    PopupsService,
    PagesPublicService,
    // Tests never look anything up on the network (they override this with a fake resolver).
    { provide: DNS_RESOLVER, useFactory: () => (underTests() ? new NoNetworkResolver() : new SystemResolver()) },
    // Certificates: the mock everywhere; the live switch has no ACME client yet (it says so).
    { provide: CERT_ISSUER, useFactory: () => (!underTests() && process.env.PAGES_ACME_LIVE === 'on' ? new UnavailableAcmeIssuer() : new MockCertificateIssuer()) },
  ],
  // M11-01 / M11-02: the tracking module adds to the site script and makes a brand's site key.
  exports: [PagesPublicService, PageRenderService, /* M11-05 SEO */ PagesService],
})
export class PagesModule {}
