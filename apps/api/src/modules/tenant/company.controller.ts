import { Body, Controller, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentCompany, mayUseBrand, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { brandInput, companyChanges } from './company-input.js';
import { type Brand, type Company, CompanyService } from './company.service.js';
import { type DataRegionView, DataRegionService } from './data-region.service.js';

/**
 * The open company and its brands (M00-04). Every member may read; company:edit and brands:manage
 * change them (M00-05). An Agency member sees only the brands assigned to them.
 */
@Controller()
export class CompanyController {
  constructor(
    @Inject(CompanyService) private readonly companies: CompanyService,
    @Inject(DataRegionService) private readonly regions: DataRegionService,
  ) {}

  @Get('company')
  @SignedInOnly()
  current(@CurrentCompany() company: CompanyContext): Promise<Company> {
    return this.companies.get(company.tenantId);
  }

  /** By id: only the open company is ever found (another company's id is 404). */
  @Get('companies/:id')
  @SignedInOnly()
  byId(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<Company> {
    return this.companies.get(company.tenantId, id);
  }

  @Patch('company')
  @RequirePermission('company:edit')
  async update(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<Company> {
    const current = await this.companies.get(company.tenantId);
    return this.companies.update(company.tenantId, company.userId, companyChanges(body, current.country));
  }

  /** M19-07: the data region and where each provider processes data (every member reads). */
  @Get('company/data-region')
  @SignedInOnly()
  dataRegion(@CurrentCompany() company: CompanyContext): Promise<DataRegionView> {
    return this.regions.view(company);
  }

  /** M19-07: { dataRegion?, outsideRegionAllowed? }. Audited. */
  @Patch('company/data-region')
  @RequirePermission('company:edit')
  updateDataRegion(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<DataRegionView> {
    return this.regions.update(company, body);
  }

  @Get('brands')
  @SignedInOnly()
  async brands(@CurrentCompany() company: CompanyContext): Promise<{ items: Brand[] }> {
    const brands = await this.companies.brands(company.tenantId);
    return { items: brands.filter((brand) => mayUseBrand(company, brand.id)) };
  }

  /** A brand an Agency member is not assigned to is "not found", like another company's. */
  @Get('brands/:id')
  @SignedInOnly()
  brand(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<Brand> {
    if (!mayUseBrand(company, id)) throw ApiError.notFound();
    return this.companies.brand(company.tenantId, id);
  }

  @Post('brands')
  @RequirePermission('brands:manage')
  createBrand(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<Brand> {
    return this.companies.createBrand(company.tenantId, company.userId, brandInput(body, true));
  }

  @Patch('brands/:id')
  @RequirePermission('brands:manage')
  updateBrand(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown): Promise<Brand> {
    return this.companies.updateBrand(company.tenantId, company.userId, id, brandInput(body, false));
  }
}
