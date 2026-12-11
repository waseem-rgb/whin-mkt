import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { CdpController, PublicCdpController } from './cdp.controller.js';
import { CdpIngestService } from './ingest.service.js';
import { CdpSourcesService } from './sources.service.js';

/** M21: the customer data platform (Events API, identity graph, accounts, real-time segments). */
@Module({
  imports: [CountryPacksModule],
  controllers: [CdpController, PublicCdpController],
  providers: [CdpSourcesService, CdpIngestService],
  exports: [CdpIngestService],
})
export class CdpModule {}
