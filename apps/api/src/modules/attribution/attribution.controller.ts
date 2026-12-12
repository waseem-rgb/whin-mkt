import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { CfoService } from './cfo.service.js';
import { CostsService } from './costs.service.js';
import { LiftService } from './lift.service.js';
import { MmmService } from './mmm.service.js';
import { OfflineService } from './offline.service.js';
import { OpportunitiesService } from './opportunities.service.js';
import { SimulatorService } from './simulator.service.js';

/**
 * M28 Attribution 2. Each route names the permission that decides it (the roles test checks every
 * role against it); services check the rest (analytics:view, company-wide only for company money).
 * Every change is audited.
 */
@Controller('attribution')
export class AttributionController {
  constructor(
    @Inject(MmmService) private readonly mmm: MmmService,
    @Inject(SimulatorService) private readonly simulatorService: SimulatorService,
    @Inject(LiftService) private readonly lift: LiftService,
    @Inject(OpportunitiesService) private readonly opportunitiesService: OpportunitiesService,
    @Inject(CostsService) private readonly costsService: CostsService,
    @Inject(OfflineService) private readonly offline: OfflineService,
    @Inject(CfoService) private readonly cfoService: CfoService,
  ) {}

  // M28-02 marketing mix model.
  @Get('mmm')
  @RequirePermission('budget:view')
  mmmOverview(@CurrentCompany() company: CompanyContext) {
    return this.mmm.overview(company);
  }

  @Post('mmm/runs')
  @HttpCode(202)
  @RequirePermission('budget:view')
  mmmRun(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.mmm.request(company, body);
  }

  @Get('mmm/runs/:id')
  @RequirePermission('budget:view')
  mmmGet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.mmm.get(company, id);
  }

  // M28-08 budget simulator (forecasts change nothing; scenarios need plan:edit).
  @Get('simulator')
  @RequirePermission('budget:view')
  simulator(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.simulatorService.overview(company, query);
  }

  @Post('simulator/forecast')
  @HttpCode(200)
  @RequirePermission('budget:view')
  forecast(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.simulatorService.forecast(company, body);
  }

  @Post('simulator/scenarios')
  @RequirePermission('plan:edit')
  saveScenario(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.simulatorService.save(company, body);
  }

  @Delete('simulator/scenarios/:id')
  @HttpCode(204)
  @RequirePermission('plan:edit')
  async deleteScenario(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    await this.simulatorService.remove(company, id);
  }

  // M28-03 lift tests (audience and geo holdouts). Changing them writes lists: segments:edit (and campaigns:edit, checked in the service).
  @Get('lift-tests')
  @RequirePermission('analytics:view')
  liftTests(@CurrentCompany() company: CompanyContext) {
    return this.lift.list(company);
  }

  @Post('lift-tests')
  @RequirePermission('segments:edit')
  liftCreate(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.lift.create(company, body);
  }

  @Put('lift-tests/:id')
  @RequirePermission('segments:edit')
  liftUpdate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.lift.update(company, id, body);
  }

  @Post('lift-tests/:id/start')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  liftStart(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lift.start(company, id);
  }

  @Post('lift-tests/:id/end')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  liftEnd(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lift.end(company, id);
  }

  @Delete('lift-tests/:id')
  @HttpCode(204)
  @RequirePermission('segments:edit')
  async liftDelete(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    await this.lift.remove(company, id);
  }

  @Get('lift-tests/:id/results')
  @RequirePermission('analytics:view')
  liftResults(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.lift.results(company, id);
  }

  // M28-04 opportunities and the B2B pipeline.
  @Get('opportunities')
  @RequirePermission('analytics:view')
  opportunities(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.opportunitiesService.list(company, query);
  }

  @Post('opportunities')
  @RequirePermission('contacts:edit')
  opportunityCreate(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.opportunitiesService.create(company, body);
  }

  @Post('opportunities/sync')
  @RequirePermission('integrations:manage')
  opportunitySync(@CurrentCompany() company: CompanyContext) {
    return this.opportunitiesService.sync(company);
  }

  @Patch('opportunities/:id')
  @RequirePermission('contacts:edit')
  opportunityUpdate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.opportunitiesService.update(company, id, body);
  }

  @Delete('opportunities/:id')
  @HttpCode(204)
  @RequirePermission('contacts:edit')
  async opportunityDelete(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    await this.opportunitiesService.remove(company, id);
  }

  @Get('pipeline')
  @RequirePermission('analytics:view')
  pipeline(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.opportunitiesService.pipeline(company, query);
  }

  // M28-05 costs per result (company-wide money) and the gross margin setting.
  @Get('costs')
  @RequirePermission('budget:view')
  costs(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.costsService.costs(company, query);
  }

  @Get('costs/export.csv')
  @RequirePermission('budget:view')
  async costsCsv(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const result = await this.costsService.costsCsv(company, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return result.csv;
  }

  @Put('settings')
  @RequirePermission('company:edit')
  saveSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.costsService.saveSettings(company, body);
  }

  // M28-06 offline conversions (CSV or API rows; hashed matching).
  @Get('offline/uploads')
  @RequirePermission('integrations:view')
  offlineUploads(@CurrentCompany() company: CompanyContext) {
    return this.offline.list(company);
  }

  @Post('offline/uploads')
  @RequirePermission('integrations:manage')
  offlineUpload(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.offline.upload(company, body);
  }

  @Post('offline/rematch')
  @RequirePermission('integrations:manage')
  offlineRematch(@CurrentCompany() company: CompanyContext) {
    return this.offline.rematch(company);
  }

  // M28-07 the one-click CFO report and its saved copies.
  @Get('cfo')
  @RequirePermission('budget:view')
  cfo(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.cfoService.preview(company, query);
  }

  @Get('cfo/export.csv')
  @RequirePermission('budget:view')
  async cfoCsv(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response): Promise<string> {
    const result = await this.cfoService.exportCsv(company, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return result.csv;
  }

  @Post('cfo/reports')
  @RequirePermission('plan:edit')
  saveCfo(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.cfoService.save(company, body);
  }

  @Get('cfo/reports/:id')
  @RequirePermission('budget:view')
  cfoCopy(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.cfoService.get(company, id);
  }

  @Delete('cfo/reports/:id')
  @RequirePermission('plan:edit')
  @HttpCode(204)
  async deleteCfo(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.cfoService.remove(company, id);
  }
}
