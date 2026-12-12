import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { AssetAltText } from './asset-alt-text.js';
import { AssetsService } from './assets.service.js';
import { BrandKitsService } from './brand-kits.service.js';
import { ContentApprovalService } from './content-approval.service.js';
import { AssetFoldersController, AssetsController, BrandKitsController, CampaignAssetsController, ContentSettingsController, TemplatesController } from './content.controller.js';
import { ContentDraftService } from './content-draft.service.js';
import { TemplatesService } from './templates.service.js';
import { PublicAssetsController } from './public-assets.js';

/**
 * M05-01 brand kits and M05-02 the asset library. M05-03 templates and M05-04 the content approval
 * workflow (CampaignsModule uses ContentApprovalService.refuseUnapproved, the scheduling gate). Later builders (email M06, landing pages M08/M09)
 * inject BrandKitsService and call forRendering(company, brandId, language).
 */
@Module({
  imports: [AiModule, AuditModule, CountryPacksModule, InboxModule],
  controllers: [BrandKitsController, AssetsController, AssetFoldersController, CampaignAssetsController, TemplatesController, ContentSettingsController, /* M08-02 */ PublicAssetsController],
  providers: [BrandKitsService, AssetsService, AssetAltText, ContentApprovalService, TemplatesService, /* M05-05 */ ContentDraftService],
  exports: [BrandKitsService, AssetsService, ContentApprovalService, ContentDraftService, /* M29-01 */ TemplatesService],
})
export class ContentModule {}
