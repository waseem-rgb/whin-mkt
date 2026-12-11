import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { OpenApiModule } from '../open-api/open-api.module.js';
import { MarketplaceController } from './marketplace.controller.js';
import { MarketplaceService } from './marketplace.service.js';

/** M22-10 the marketplace: every connector and partner app; apps get a scoped API key on install. */
@Module({
  imports: [AuditModule, IntegrationsModule, OpenApiModule],
  controllers: [MarketplaceController],
  providers: [MarketplaceService],
})
export class MarketplaceModule {}
