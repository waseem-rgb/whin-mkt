import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { ApiKeysService } from './api-keys.service.js';
import { ApiKeysController, OpenApiController } from './open-api.controller.js';
import { OpenApiService } from './open-api.service.js';

/**
 * M22-09 the public API v1 (/v1/open/…, REST and read-only GraphQL) and its keys (Settings › API
 * keys). M22-10's marketplace imports it for partner apps' keys.
 */
@Module({
  imports: [AuditModule, ContactsModule, SegmentsModule, CampaignsModule],
  controllers: [ApiKeysController, OpenApiController],
  providers: [ApiKeysService, OpenApiService],
  exports: [ApiKeysService],
})
export class OpenApiModule {}
