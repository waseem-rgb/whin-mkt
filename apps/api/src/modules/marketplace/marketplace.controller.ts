import { Body, Controller, Delete, Get, Inject, Param, Post } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { MarketplaceService } from './marketplace.service.js';

/** M22-10 Settings › Marketplace: integrations:view browses; integrations:manage installs and uninstalls apps. */
@Controller('marketplace')
export class MarketplaceController {
  constructor(@Inject(MarketplaceService) private readonly marketplace: MarketplaceService) {}

  @Get()
  @RequirePermission('integrations:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.marketplace.list(company);
  }

  @Post('apps/:id/install')
  @RequirePermission('integrations:manage')
  install(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.marketplace.install(company, id, body);
  }

  @Delete('apps/:id')
  @RequirePermission('integrations:manage')
  uninstall(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.marketplace.uninstall(company, id);
  }
}
