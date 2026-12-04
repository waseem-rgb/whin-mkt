import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialInboxService } from './social-inbox.service.js';
import { SocialListeningService } from './social-listening.service.js';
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
    @Inject(SocialInboxService) private readonly inbox: SocialInboxService,
    @Inject(SocialListeningService) private readonly listening: SocialListeningService,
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

  // ------------------------------------------------------------ M12-03 the social inbox

  @Get('inbox')
  @RequirePermission('channels:view')
  listInbox(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.inbox.list(company, query);
  }

  @Get('inbox-team')
  @RequirePermission('channels:view')
  inboxTeam(@CurrentCompany() company: CompanyContext) {
    return this.inbox.team(company);
  }

  @Get('inbox/:id')
  @RequirePermission('channels:view')
  getItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.inbox.get(company, id);
  }

  @Post('inbox/:id/assign')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  assignItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.assign(company, id, body);
  }

  @Put('inbox/:id/tags')
  @RequirePermission('contacts:edit')
  tagItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.setTags(company, id, body);
  }

  @Post('inbox/:id/close')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  closeItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.inbox.setStatus(company, id, 'closed');
  }

  @Post('inbox/:id/reopen')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  reopenItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.inbox.setStatus(company, id, 'open');
  }

  @Post('inbox/:id/reply')
  @HttpCode(200)
  @RequirePermission('sends:send')
  replyItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.reply(company, id, body);
  }

  @Post('inbox/:id/draft')
  @HttpCode(200)
  @RequirePermission('sends:send')
  draftItem(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.draft(company, id, body, auth.user.language);
  }

  @Post('inbox/:id/lead')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  leadFromItem(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.createLead(company, id, body);
  }

  /** This computer only: the mock network sends a comment, direct message or mention through its signed webhook. */
  @Post('accounts/:id/simulate')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  simulate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inbox.simulate(company, id, body);
  }

  // ------------------------------------------------------------ M12-04 listening

  @Get('listening')
  @RequirePermission('channels:view')
  listeningOverview(@CurrentCompany() company: CompanyContext) {
    return this.listening.overview(company);
  }

  @Get('listening/mentions')
  @RequirePermission('channels:view')
  listeningMentions(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.listening.mentions(company, query);
  }

  @Post('listening/keywords')
  @RequirePermission('campaigns:edit')
  addKeyword(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.listening.addKeyword(company, body);
  }

  @Delete('listening/keywords/:id')
  @RequirePermission('campaigns:edit')
  removeKeyword(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.listening.removeKeyword(company, id);
  }

  @Post('listening/keywords/:id/simulate-spike')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  simulateSpike(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.listening.simulateSpike(company, id);
  }
}

/**
 * M12-03: the networks' webhooks for comments, direct messages and mentions (the mock network on
 * this computer). No session and no same-origin check: the signature over the raw body is the
 * proof (app-setup.ts and security/same-origin.ts list the exemption).
 */
@Controller('public/social-webhooks')
export class SocialWebhookController {
  constructor(@Inject(SocialInboxService) private readonly inbox: SocialInboxService) {}

  @Public()
  @Post(':accountId')
  @HttpCode(200)
  async receive(@Param('accountId') accountId: string, @Req() request: Request) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
    const result = await this.inbox.receive(accountId, raw, headers, headers[CLIENT_IP_HEADER] ?? null);
    return { received: result.received, stored: result.stored, duplicates: result.duplicates, ignored: result.ignored };
  }
}
