import { Module } from '@nestjs/common';
import { CompanyController } from './company.controller.js';
import { CompanyService } from './company.service.js';

/** Companies (tenants) and brands (M00-04). */
@Module({ controllers: [CompanyController], providers: [CompanyService], exports: [CompanyService] })
export class TenantModule {}
