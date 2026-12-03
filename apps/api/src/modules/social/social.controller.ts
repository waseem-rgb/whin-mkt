import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialPostsService } from './social-posts.service.js';

/**
 * M12-01: connected social accounts. channels:view reads; integrations:manage connects, reconnects,
 * disconnects and chooses who may post. The mock network's consent page (this app) asks the API
 * for its choices and its answer, as the signed-in person (no public endpoint).
 */
@Controller('social')
export class SocialController {
  constructor(
    @Inject(SocialAccountsService) private readonly accounts: SocialAccountsService,
    @Inject(SocialPostsService) private readonly posts: SocialPostsService,
  ) {}

  @Get('accounts')
  @RequirePermission('channels:view')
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

  @Get('accounts/:id')
  @RequirePermission('channels:view')
  getAccount(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.get(company, id);
  }

  @Put('accounts/:id/access')
  @RequirePermission('integrations:manage')
  access(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.accounts.updateAccess(company, id, body);
  }

  @Post('accounts/:id/disconnect')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  disconnect(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.disconnect(company, id);
  }

  @Get('mock/:network/consent')
  @RequirePermission('integrations:manage')
  mockConsent(@CurrentCompany() company: CompanyContext, @Param('network') network: string, @Query('state') state: string) {
    return this.accounts.mockConsent(company, network, state);
  }

  @Post('mock/:network/authorize')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  mockAuthorize(@CurrentCompany() company: CompanyContext, @Param('network') network: string, @Body() body: unknown) {
    return this.accounts.mockAuthorize(company, network, body);
  }

  // ------------------------------------------------------------ M12-02 posts

  @Get('options')
  @RequirePermission('channels:view')
  options(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.posts.options(company, query);
  }

  @Get('best-time')
  @RequirePermission('channels:view')
  bestTime(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.posts.bestTime(company, query);
  }

  @Get('posts')
  @RequirePermission('channels:view')
  listPosts(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.posts.list(company, query);
  }

  @Post('posts')
  @RequirePermission('sends:send')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.posts.create(company, body);
  }

  @Get('posts/:id')
  @RequirePermission('channels:view')
  getPost(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.posts.get(company, id);
  }

  @Put('posts/:id')
  @RequirePermission('sends:send')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.posts.update(company, id, body);
  }

  @Post('posts/:id/submit')
  @HttpCode(200)
  @RequirePermission('sends:send')
  submit(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.posts.submit(company, id, body);
  }

  @Post('posts/:id/cancel')
  @HttpCode(200)
  @RequirePermission('sends:send')
  cancel(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.posts.cancel(company, id);
  }

  @Post('posts/:id/retry')
  @HttpCode(200)
  @RequirePermission('sends:send')
  retry(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.posts.retry(company, id);
  }

  @Delete('posts/:id')
  @RequirePermission('sends:send')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.posts.remove(company, id);
  }
}
