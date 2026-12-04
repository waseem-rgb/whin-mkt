import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Database } from '../../database/database.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { LoyaltyPublicService } from './loyalty-public.service.js';
import { LoyaltyService } from './loyalty.service.js';

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/**
 * M15-01, M15-02, M15-03: loyalty:view reads (members' names and balances: contacts:view on the
 * route, loyalty:view checked in the service); loyalty:edit changes rules, tiers, rewards, redeems and records referrals;
 * loyalty:manage changes the programme, its points source, adjusts points and reviews referrals.
 */
@Controller('loyalty')
export class LoyaltyController {
  constructor(@Inject(LoyaltyService) private readonly loyalty: LoyaltyService) {}

  @Get()
  @RequirePermission('loyalty:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.loyalty.overview(company);
  }

  @Put('programme')
  @RequirePermission('loyalty:manage')
  saveProgramme(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.saveProgramme(company, body);
  }

  @Post('programme/source')
  @HttpCode(200)
  @RequirePermission('loyalty:manage')
  switchSource(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.switchSource(company, body);
  }

  @Post('run')
  @HttpCode(200)
  @RequirePermission('loyalty:manage')
  run(@CurrentCompany() company: CompanyContext) {
    return this.loyalty.runNow(company);
  }

  @Post('tiers')
  @RequirePermission('loyalty:edit')
  addTier(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.saveTier(company, null, body);
  }

  @Put('tiers/:id')
  @RequirePermission('loyalty:edit')
  saveTier(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.loyalty.saveTier(company, id, body);
  }

  @Post('rules')
  @RequirePermission('loyalty:edit')
  addRule(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.saveRule(company, null, body);
  }

  @Put('rules/:id')
  @RequirePermission('loyalty:edit')
  saveRule(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.loyalty.saveRule(company, id, body);
  }

  @Post('rewards')
  @RequirePermission('loyalty:edit')
  addReward(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.saveReward(company, null, body);
  }

  @Put('rewards/:id')
  @RequirePermission('loyalty:edit')
  saveReward(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.loyalty.saveReward(company, id, body);
  }

  @Get('members')
  @RequirePermission('contacts:view')
  members(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.loyalty.members(company, query);
  }

  @Post('members')
  @RequirePermission('loyalty:edit')
  enrol(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.enrol(company, body);
  }

  @Get('members/:id')
  @RequirePermission('contacts:view')
  member(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loyalty.member(company, id);
  }

  @Post('members/:id/adjust')
  @HttpCode(200)
  @RequirePermission('loyalty:manage')
  adjust(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.loyalty.adjust(company, id, body);
  }

  @Post('members/:id/redeem')
  @RequirePermission('loyalty:edit')
  redeem(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.loyalty.redeem(company, id, body);
  }

  @Post('members/:id/referral-link')
  @HttpCode(200)
  @RequirePermission('loyalty:edit')
  referralLink(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loyalty.referralLink(company, id);
  }

  @Post('redemptions/:id/cancel')
  @HttpCode(200)
  @RequirePermission('loyalty:edit')
  cancelRedemption(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loyalty.cancelRedemption(company, id);
  }

  @Get('codes/:code')
  @RequirePermission('loyalty:view')
  checkCode(@CurrentCompany() company: CompanyContext, @Param('code') code: string) {
    return this.loyalty.checkCode(company, code);
  }

  @Post('codes/use')
  @HttpCode(200)
  @RequirePermission('loyalty:edit')
  useCode(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.useCode(company, body);
  }

  @Get('contacts/:contactId')
  @RequirePermission('contacts:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string) {
    return this.loyalty.ofContact(company, contactId);
  }

  @Get('referrals')
  @RequirePermission('loyalty:view')
  referrals(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.loyalty.referrals(company, query);
  }

  @Post('referrals')
  @RequirePermission('loyalty:edit')
  recordReferral(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.loyalty.recordReferral(company, body);
  }

  @Post('referrals/:id/approve')
  @HttpCode(200)
  @RequirePermission('loyalty:manage')
  approve(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loyalty.review(company, id, 'approve');
  }

  @Post('referrals/:id/reject')
  @HttpCode(200)
  @RequirePermission('loyalty:manage')
  reject(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loyalty.review(company, id, 'reject');
  }
}

/** M15-03: the public referral page. No sign-in: the code names the programme. */
@Controller('public/referrals')
export class PublicReferralsController {
  constructor(
    @Inject(LoyaltyPublicService) private readonly referrals: LoyaltyPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get(':code')
  @Public()
  async page(@Req() request: Request, @Param('code') code: string, @Query('lang') lang?: string) {
    await checkLimits(this.database.pool, [{ key: `referral-view:ip:${clientIp(request) ?? 'unknown'}`, max: 300, seconds: 10 * 60 }]);
    return this.referrals.page(code, lang);
  }

  @Post(':code/join')
  @HttpCode(200)
  @Public()
  async join(@Req() request: Request, @Param('code') code: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    const ip = clientIp(request);
    const language = (body as { language?: unknown } | null)?.language;
    if (language === 'en' || language === 'ar' || language === 'hi') request.headers['accept-language'] = language;
    // Per code and per address: a person sends one or two; a flood stops here.
    await checkLimits(this.database.pool, [
      { key: `referral-join:code:${String(code).slice(0, 12)}`, max: 30, seconds: 60 * 60 },
      { key: `referral-join:ip:${ip ?? 'unknown'}`, max: 10, seconds: 10 * 60 },
    ]);
    return this.referrals.join(code, body, { ip, userAgent: userAgent ?? null });
  }
}
