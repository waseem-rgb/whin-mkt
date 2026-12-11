import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { ApiError } from '../../../errors/api-error.js';
import { can, type CompanyContext, CurrentCompany, RequirePermission } from '../../identity/session-context.js';
import { HubWarehouseService } from './hub-warehouse.service.js';

/**
 * M22-07: a warehouse connector's models (reverse ETL) and audiences. Reading needs integrations:view;
 * changes and runs integrations:manage; audiences (they fill a list) also segments:edit.
 */
@Controller('connectors/:provider/warehouse')
export class HubWarehouseController {
  constructor(@Inject(HubWarehouseService) private readonly warehouse: HubWarehouseService) {}

  @Get()
  @RequirePermission('integrations:view')
  overview(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.warehouse.overview(company, provider);
  }

  @Post('models')
  @RequirePermission('integrations:manage')
  createModel(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.warehouse.saveModel(company, provider, null, body);
  }

  @Put('models/:id')
  @RequirePermission('integrations:manage')
  updateModel(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string, @Body() body: unknown) {
    return this.warehouse.saveModel(company, provider, id, body);
  }

  @Delete('models/:id')
  @RequirePermission('integrations:manage')
  deleteModel(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string) {
    return this.warehouse.remove(company, provider, 'model', id);
  }

  @Post('models/:id/run')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  runModel(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string) {
    return this.warehouse.runNow(company, provider, 'model', id);
  }

  @Post('audiences')
  @RequirePermission('integrations:manage')
  createAudience(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    lists(company);
    return this.warehouse.saveAudience(company, provider, null, body);
  }

  @Put('audiences/:id')
  @RequirePermission('integrations:manage')
  updateAudience(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string, @Body() body: unknown) {
    lists(company);
    return this.warehouse.saveAudience(company, provider, id, body);
  }

  @Delete('audiences/:id')
  @RequirePermission('integrations:manage')
  deleteAudience(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string) {
    lists(company);
    return this.warehouse.remove(company, provider, 'audience', id);
  }

  @Post('audiences/:id/run')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  runAudience(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string) {
    lists(company);
    return this.warehouse.runNow(company, provider, 'audience', id);
  }
}

/** An audience fills a list: the person also needs segments:edit. */
function lists(company: CompanyContext): void {
  if (!can(company, 'segments:edit')) throw ApiError.forbidden();
}
