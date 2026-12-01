import { Module } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';

/**
 * M00-10: links to WHIN-Finance and WHIN-CRM (docs/integrations/). Later stories import this
 * module and ask IntegrationsService for `finance(tenantId)` / `crm(tenantId)`.
 */
@Module({ controllers: [IntegrationsController], providers: [IntegrationsService], exports: [IntegrationsService] })
export class IntegrationsModule {}

