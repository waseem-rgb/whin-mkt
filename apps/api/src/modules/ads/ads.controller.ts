import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsAudiencesService } from './ads-audiences.service.js';
import { AdsConversionsService } from './ads-conversions.service.js';
import { AdsPacingService } from './ads-pacing.service.js';
import { AdsSyncService } from './ads-sync.service.js';

/**
 * M13-01 ad accounts and campaigns: campaigns:view reads (money only with budget:view);
 * integrations:manage connects, reconnects, disconnects and syncs; campaigns:edit maps an ad
 * campaign to a WHIN campaign. The mock platform's consent page (this app) asks the API for its
 * choices and its answer, as the signed-in person (no public endpoint).
 * M13-02 ad audiences: segments:view reads; segments:edit (never Agency) changes.
 * M13-03 offline conversions: campaigns:view reads (no personal data; values with budget:view);
 * integrations:manage turns them on, uploads now and retries. M13-04 pacing: budget:view reads;
 * budget:edit checks, applies, dismisses and undoes; budget:approve changes the settings.
 */
@Controller('ads')
export class AdsController {
  constructor(
    @Inject(AdsAccountsService) private readonly accounts: AdsAccountsService,
    @Inject(AdsSyncService) private readonly sync: AdsSyncService,
    @Inject(AdsAudiencesService) private readonly audiences: AdsAudiencesService,
    @Inject(AdsConversionsService) private readonly conversions: AdsConversionsService,
    @Inject(AdsPacingService) private readonly pacing: AdsPacingService,
  ) {}

  @Get('accounts')
  @RequirePermission('campaigns:view')
  listAccounts(@CurrentCompany() company: CompanyContext) {
    return this.accounts.list(company);
  }

  @Post('accounts/connect')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  connect(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.accounts.start(company, body);
  }

  @Post('accounts/callback')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  callback(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.accounts.callback(company, body);
  }

  @Get('grants/:id')
  @RequirePermission('integrations:manage')
  grant(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.grant(company, id);
  }

  @Post('grants/:id/accounts')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  async pick(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    const ids = await this.accounts.pick(company, id, body);
    // The first sync right away (30 days), so the new account shows its campaigns.
    for (const accountId of ids) await this.sync.syncAccount(company.tenantId, accountId, 'connect');
    const list = await this.accounts.list(company);
    return { items: list.items.filter((item) => ids.includes(item.id)) };
  }

  @Get('accounts/:id')
  @RequirePermission('campaigns:view')
  getAccount(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.get(company, id);
  }

  @Post('accounts/:id/sync')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  syncNow(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sync.syncNow(company, id);
  }

  @Post('accounts/:id/disconnect')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  disconnect(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.disconnect(company, id, (client, row) => this.audiences.removeForAccount(client, row));
  }

  @Get('mock/:platform/consent')
  @RequirePermission('integrations:manage')
  mockConsent(@CurrentCompany() company: CompanyContext, @Param('platform') platform: string, @Query('state') state: string) {
    return this.accounts.mockConsent(company, platform, state);
  }

  @Post('mock/:platform/authorize')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  mockAuthorize(@CurrentCompany() company: CompanyContext, @Param('platform') platform: string, @Body() body: unknown) {
    return this.accounts.mockAuthorize(company, platform, body);
  }

  // ------------------------------------------------------------ campaigns

  @Get('campaigns')
  @RequirePermission('campaigns:view')
  listCampaigns(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.sync.list(company, query);
  }

  @Get('campaigns/:id')
  @RequirePermission('campaigns:view')
  getCampaign(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.sync.get(company, id, query);
  }

  @Put('campaigns/:id/mapping')
  @RequirePermission('campaigns:edit')
  map(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sync.map(company, id, body);
  }

  // ------------------------------------------------------------ audiences (M13-02)

  @Get('audiences')
  @RequirePermission('segments:view')
  listAudiences(@CurrentCompany() company: CompanyContext) {
    return this.audiences.list(company);
  }

  @Post('audiences')
  @RequirePermission('segments:edit')
  createAudience(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.audiences.create(company, body);
  }

  @Get('audiences/:id')
  @RequirePermission('segments:view')
  getAudience(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.audiences.get(company, id);
  }

  @Put('audiences/:id')
  @RequirePermission('segments:edit')
  updateAudience(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.audiences.update(company, id, body);
  }

  @Post('audiences/:id/refresh')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  refreshAudience(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.audiences.refreshNow(company, id);
  }

  @Post('audiences/:id/lookalike')
  @RequirePermission('segments:edit')
  lookalike(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.audiences.lookalike(company, id, body);
  }

  @Delete('audiences/:id')
  @RequirePermission('segments:edit')
  removeAudience(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.audiences.remove(company, id);
  }

  // ------------------------------------------------------------ offline conversions (M13-03)

  @Get('conversions')
  @RequirePermission('campaigns:view')
  conversionsOverview(@CurrentCompany() company: CompanyContext) {
    return this.conversions.overview(company);
  }

  @Put('accounts/:id/conversions')
  @RequirePermission('integrations:manage')
  conversionSettings(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.conversions.updateSettings(company, id, body);
  }

  @Post('accounts/:id/conversions/upload')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  uploadConversions(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversions.uploadNow(company, id);
  }

  @Post('conversions/:id/retry')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  retryConversion(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversions.retry(company, id);
  }

  // ------------------------------------------------------------ pacing (M13-04)

  @Get('pacing')
  @RequirePermission('budget:view')
  pacingOverview(@CurrentCompany() company: CompanyContext) {
    return this.pacing.overview(company);
  }

  @Put('pacing/settings')
  @RequirePermission('budget:approve')
  pacingSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.pacing.updateSettings(company, body);
  }

  @Post('pacing/check')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  pacingCheck(@CurrentCompany() company: CompanyContext) {
    return this.pacing.checkNow(company);
  }

  @Post('pacing/changes/:id/apply')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  applySuggestion(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pacing.applySuggestion(company, id);
  }

  @Post('pacing/changes/:id/dismiss')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  dismissSuggestion(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pacing.dismiss(company, id);
  }

  @Post('pacing/changes/:id/undo')
  @HttpCode(200)
  @RequirePermission('budget:edit')
  undoChange(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pacing.undo(company, id);
  }
}
