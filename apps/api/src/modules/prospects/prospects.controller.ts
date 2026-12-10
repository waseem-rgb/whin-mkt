import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ProspectsService } from './prospects.service.js';

/**
 * M18-01 (WD-230): the Google Maps business finder and saved prospects. campaigns:view reads
 * (Viewer included; Agency: their brands only); campaigns:edit searches, saves and removes.
 */
@Controller('prospects')
export class ProspectsController {
  constructor(@Inject(ProspectsService) private readonly prospects: ProspectsService) {}

  @Get('finder')
  @RequirePermission('campaigns:view')
  status(@CurrentCompany() company: CompanyContext) {
    return this.prospects.status(company);
  }

  @Post('search')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  search(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.prospects.search(company, auth.user.language, body);
  }

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.prospects.list(company, auth.user.language, query);
  }

  @Post()
  @RequirePermission('campaigns:edit')
  save(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.prospects.save(company, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('campaigns:edit')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.prospects.remove(company, id);
  }
}
