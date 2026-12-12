import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { ExperimentTestsService } from './tests.service.js';

/** M27-02: the Experiments page's tests (campaigns:view reads; campaigns:edit changes, audited). */
@Controller('experiments')
export class ExperimentsTestsController {
  constructor(@Inject(ExperimentTestsService) private readonly tests: ExperimentTestsService) {}

  @Get('tests')
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.tests.list(company);
  }

  @Get('options')
  @RequirePermission('campaigns:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.tests.options(company);
  }

  @Get('tests/:id')
  @RequirePermission('campaigns:view')
  one(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.tests.get(company, id);
  }

  @Post('tests')
  @RequirePermission('campaigns:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.tests.create(company, body);
  }

  @Put('tests/:id')
  @RequirePermission('campaigns:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tests.update(company, id, body);
  }

  @Post('tests/:id/status')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tests.setStatus(company, id, body);
  }

  @Post('tests/:id/apply')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  apply(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.tests.apply(company, id);
  }
}
