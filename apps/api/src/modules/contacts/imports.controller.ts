import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ImportsService } from './imports.service.js';

/**
 * M01-02: contact imports (contacts:edit). Upload { fileName, content: base64 } (≤ 10 MB) → preview
 * with the settings → commit (all rows or none) or discard. Listed before ContactsController so
 * /contacts/imports is not read as a contact id.
 */
@Controller('contacts/imports')
export class ImportsController {
  constructor(@Inject(ImportsService) private readonly imports: ImportsService) {}

  @Get()
  @RequirePermission('contacts:edit')
  list(@CurrentCompany() company: CompanyContext) {
    return this.imports.list(company);
  }

  @Post()
  @RequirePermission('contacts:edit')
  upload(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.imports.upload(company, body);
  }

  @Get(':id')
  @RequirePermission('contacts:edit')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.imports.get(company, id);
  }

  /** { mapping, consent, duplicatePolicy, brandId } → errors per row, a preview and the counts. */
  @Post(':id/preview')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  preview(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.imports.preview(company, id, body, auth.user.language);
  }

  @Post(':id/commit')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  commit(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.imports.commit(company, id, body, auth.user.language);
  }

  @Post(':id/discard')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  discard(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.imports.discard(company, id);
  }
}
