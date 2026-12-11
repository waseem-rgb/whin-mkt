import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { FallbackService } from './fallback.service.js';

/** Settings › Sending › Fallback (M20-12): channels:view reads, integrations:manage changes (audited). */
@Controller('sending/fallback')
export class FallbackController {
  constructor(@Inject(FallbackService) private readonly fallback: FallbackService) {}

  @Get()
  @RequirePermission('channels:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.fallback.list(company);
  }

  /** { brandId, fromChannel, toChannel, position?, onFailed?, afterMinutes?, onUnreachable?, smsTemplates?, enabled? }. */
  @Post()
  @RequirePermission('integrations:manage')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.fallback.save(company, body, null);
  }

  @Put(':id')
  @RequirePermission('integrations:manage')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.fallback.save(company, body, /^[0-9a-f-]{36}$/i.test(id) ? id : '00000000-0000-0000-0000-000000000000');
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('integrations:manage')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.fallback.remove(company, id);
  }
}
