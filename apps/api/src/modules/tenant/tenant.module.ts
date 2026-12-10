import { Module } from '@nestjs/common';
import { CompanyController } from './company.controller.js';
import { CompanyService } from './company.service.js';
import { DataRegionService } from './data-region.service.js';

/** Companies (tenants) and brands (M00-04); M19-07: the data region. */
@Module({ controllers: [CompanyController], providers: [CompanyService, DataRegionService], exports: [CompanyService, DataRegionService] })
export class TenantModule {}
