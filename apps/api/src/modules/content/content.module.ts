import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { AssetAltText } from './asset-alt-text.js';
import { AssetsService } from './assets.service.js';
import { BrandKitsService } from './brand-kits.service.js';
import { AssetFoldersController, AssetsController, BrandKitsController, CampaignAssetsController } from './content.controller.js';

/**
 * M05-01 brand kits and M05-02 the asset library. Later builders (email M06, landing pages M08/M09)
 * inject BrandKitsService and call forRendering(company, brandId, language).
 */
@Module({
  imports: [AiModule, AuditModule, CountryPacksModule],
  controllers: [BrandKitsController, AssetsController, AssetFoldersController, CampaignAssetsController],
  providers: [BrandKitsService, AssetsService, AssetAltText],
  exports: [BrandKitsService, AssetsService],
})
export class ContentModule {}
