import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { HubChatController } from './hub/hub-chat.controller.js';
import { HubChatService } from './hub/hub-chat.service.js';
import { HubController, HubWebhookController } from './hub/hub.controller.js';
import { HubRecordsService } from './hub/hub-records.service.js';
import { HubSyncService } from './hub/hub-sync.service.js';
import { HubCommerceService } from './hub/hub-commerce.service.js';
import { HubAnalyticsController } from './hub/hub-analytics.controller.js';
import { HubAnalyticsService } from './hub/hub-analytics.service.js';
import { HubCrmService } from './hub/hub-crm.service.js';
import { HubWarehouseController } from './hub/hub-warehouse.controller.js';
import { HubWarehouseService } from './hub/hub-warehouse.service.js';
import { HubSupportService } from './hub/hub-support.service.js';
import { HubTicketsController } from './hub/hub-tickets.controller.js';
import { HubService } from './hub/hub.service.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';

/**
 * M00-10: links to WHIN-Finance and WHIN-CRM (docs/integrations/). Later stories import this
 * module and ask IntegrationsService for `finance(tenantId)` / `crm(tenantId)`.
 * M22: the integrations hub (connectors, sync engine, provider webhooks); later stories add their
 * object handlers to HubRecordsService and HubSyncService.
 */
@Module({
  imports: [CountryPacksModule, InboxModule],
  controllers: [IntegrationsController, HubController, HubWebhookController, HubTicketsController, HubAnalyticsController, HubWarehouseController, HubChatController],
  providers: [IntegrationsService, HubService, HubRecordsService, HubSyncService, HubCrmService, HubCommerceService, HubSupportService, HubAnalyticsService, HubWarehouseService, HubChatService],
  exports: [IntegrationsService, HubService, HubRecordsService, HubSyncService],
})
export class IntegrationsModule {}
