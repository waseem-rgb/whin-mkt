import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { ConsentBannerService } from './consent-banner.service.js';
import { LinksService } from './links.service.js';
import { PageAnalyticsService } from './page-analytics.service.js';
import { SeoService } from './seo.service.js';
import { SiteTrackingService } from './site-tracking.service.js';

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/**
 * M11-01 / M11-02: Settings › Website tracking — the site key and snippet, allowed domains, "Check
 * install", the numbers, and the consent banner. content:view reads; content:edit changes the
 * tracking settings; notices:manage changes the banner; analytics:view reads the numbers.
 */
@Controller('tracking')
export class TrackingController {
  constructor(
    @Inject(SiteTrackingService) private readonly sites: SiteTrackingService,
    @Inject(ConsentBannerService) private readonly banners: ConsentBannerService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(PageAnalyticsService) private readonly pageAnalytics: PageAnalyticsService,
    @Inject(SeoService) private readonly seo: SeoService,
  ) {}

  @Get('sites')
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.sites.list(company);
  }

  @Post('sites/:brandId')
  @HttpCode(200)
  @RequirePermission('content:edit')
  ensure(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.sites.ensure(company, brandId);
  }

  @Put('sites/:brandId')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.sites.update(company, brandId, body);
  }

  @Post('sites/:brandId/check')
  @HttpCode(200)
  @RequirePermission('content:edit')
  check(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.sites.check(company, brandId);
  }

  @Get('sites/:brandId/stats')
  @RequirePermission('analytics:view')
  stats(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Query('days') days?: string) {
    return this.sites.stats(company, brandId, days);
  }

  // ------------------------------------------------------------------ M11-04 page analytics

  @Get('sites/:brandId/pages')
  @RequirePermission('analytics:view')
  pages(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Query() query: Record<string, unknown>) {
    return this.pageAnalytics.report(company, brandId, query);
  }

  @Get('sites/:brandId/pages/export.csv')
  @RequirePermission('analytics:view')
  async pagesCsv(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: Response) {
    const result = await this.pageAnalytics.exportCsv(company, brandId, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return result.csv;
  }

  @Get('sites/:brandId/live')
  @RequirePermission('analytics:view')
  live(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.pageAnalytics.live(company, brandId);
  }

  @Get('sites/:brandId/goals')
  @RequirePermission('analytics:view')
  goals(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.pageAnalytics.goals(company, brandId);
  }

  @Put('sites/:brandId/goals')
  @RequirePermission('content:edit')
  saveGoals(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.pageAnalytics.saveGoals(company, brandId, body);
  }

  // ------------------------------------------------------------------ M11-05 SEO checks

  @Get('seo/:brandId')
  @RequirePermission('content:view')
  seoLatest(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.seo.latest(company, brandId);
  }

  @Post('seo/:brandId/check')
  @HttpCode(200)
  @RequirePermission('content:edit')
  seoCheck(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.seo.check(company, brandId);
  }

  @Post('seo/pages/:pageId/suggest')
  @HttpCode(200)
  @RequirePermission('content:edit')
  seoSuggest(@CurrentCompany() company: CompanyContext, @Param('pageId') pageId: string) {
    return this.seo.suggest(company, pageId);
  }

  @Get('banners/:brandId')
  @RequirePermission('content:view')
  banner(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.banners.get(company, brandId);
  }

  @Put('banners/:brandId')
  @RequirePermission('notices:manage')
  saveBanner(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.banners.update(company, brandId, body);
  }

  // ------------------------------------------------------------------ M11-03 UTM rules and links

  @Get('utm-rules')
  @RequirePermission('campaigns:view')
  rules(@CurrentCompany() company: CompanyContext) {
    return this.links.rules(company);
  }

  @Put('utm-rules')
  @RequirePermission('company:edit')
  saveRules(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.links.updateRules(company, body);
  }

  @Post('utm/check')
  @HttpCode(200)
  @RequirePermission('campaigns:view')
  checkUtm(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.links.check(company, body);
  }

  @Get('links/options')
  @RequirePermission('campaigns:view')
  linkOptions(@CurrentCompany() company: CompanyContext) {
    return this.links.options(company);
  }

  @Get('links')
  @RequirePermission('campaigns:view')
  linkList(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.links.list(company, query);
  }

  @Post('links')
  @RequirePermission('campaigns:edit')
  createLink(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.links.create(company, body);
  }

  @Post('links/bulk')
  @RequirePermission('campaigns:edit')
  bulkLinks(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.links.bulk(company, body);
  }

  @Get('links/:id')
  @RequirePermission('campaigns:view')
  link(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.links.get(company, id);
  }

  @Put('links/:id')
  @RequirePermission('campaigns:edit')
  updateLink(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.links.update(company, id, body);
  }
}

/**
 * M11: what the brand's site script and short links call (no sign-in; the public site key or link
 * code is the key). Hits and consent choices are always answered "received" with nothing in them.
 */
@Controller('public')
export class PublicTrackingController {
  constructor(
    @Inject(SiteTrackingService) private readonly sites: SiteTrackingService,
    @Inject(ConsentBannerService) private readonly banners: ConsentBannerService,
    @Inject(LinksService) private readonly links: LinksService,
  ) {}

  @Get('sites/:siteKey/collect')
  @Public()
  async collect(@Req() request: Request, @Param('siteKey') siteKey: string, @Query() query: Record<string, unknown>, @Res() response: Response) {
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : null;
    const referer = typeof request.headers.referer === 'string' ? request.headers.referer : null;
    await this.sites.collect(siteKey, query, { ip: clientIp(request), userAgent: request.headers['user-agent'] ?? null, origin, referer });
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Cache-Control', 'no-store');
    response.status(204).end();
  }

  @Get('sites/:siteKey/consent')
  @Public()
  async consent(@Req() request: Request, @Param('siteKey') siteKey: string, @Query() query: Record<string, unknown>, @Res() response: Response) {
    await this.banners.record(siteKey, query, clientIp(request));
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Cache-Control', 'no-store');
    response.status(204).end();
  }

  @Get('links/:code')
  @Public()
  resolve(@Req() request: Request, @Param('code') code: string, @Headers('user-agent') userAgent?: string, @Headers('referer') referer?: string) {
    return this.links.resolve(code, { ip: clientIp(request), userAgent: userAgent ?? null, referer: referer ?? null });
  }
}
