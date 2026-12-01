import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';

/**
 * M00-10: links to WHIN-Finance and WHIN-CRM (docs/integrations/). Later stories import this
 * module and ask IntegrationsService for `finance(tenantId)` / `crm(tenantId)`.
 */
@Module({ imports: [CountryPacksModule], controllers: [IntegrationsController], providers: [IntegrationsService], exports: [IntegrationsService] })
export class IntegrationsModule {}

