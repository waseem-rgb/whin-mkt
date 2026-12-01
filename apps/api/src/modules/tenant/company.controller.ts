import { Body, Controller, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, requireOwner } from '../identity/session-context.js';
import { brandInput, companyChanges } from './company-input.js';
import { type Brand, type Company, CompanyService } from './company.service.js';

/**
 * The open company and its brands (M00-04). Every signed-in member may read; only an owner may
 * change (until M00-05 brings permissions).
 */
@Controller()
export class CompanyController {
  constructor(@Inject(CompanyService) private readonly companies: CompanyService) {}

  @Get('company')
  current(@CurrentCompany() company: CompanyContext): Promise<Company> {
    return this.companies.get(company.tenantId);
  }

  /** By id: only the open company is ever found (another company's id is 404). */
  @Get('companies/:id')
  byId(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<Company> {
    return this.companies.get(company.tenantId, id);
  }

  @Patch('company')
  async update(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<Company> {
    requireOwner(company); // M00-05: replace with permission company:edit
    const current = await this.companies.get(company.tenantId);
    return this.companies.update(company.tenantId, company.userId, companyChanges(body, current.country));
  }

  @Get('brands')
  async brands(@CurrentCompany() company: CompanyContext): Promise<{ items: Brand[] }> {
    return { items: await this.companies.brands(company.tenantId) };
  }

  @Get('brands/:id')
  brand(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<Brand> {
    return this.companies.brand(company.tenantId, id);
  }

  @Post('brands')
  createBrand(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<Brand> {
    requireOwner(company); // M00-05: replace with permission brands:manage
    return this.companies.createBrand(company.tenantId, company.userId, brandInput(body, true));
  }

  @Patch('brands/:id')
  updateBrand(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown): Promise<Brand> {
    requireOwner(company); // M00-05: replace with permission brands:manage
    return this.companies.updateBrand(company.tenantId, company.userId, id, brandInput(body, false));
  }
}
