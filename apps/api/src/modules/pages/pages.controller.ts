import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { PageDomainsService } from './page-domains.service.js';
import { PagesPublicService } from './pages-public.service.js';
import { PagesService } from './pages.service.js';
import { PopupsService } from './popups.service.js';

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/**
 * M08-02: landing pages (the Landing pages app). content:view reads pages, versions and results;
 * content:edit makes, changes, publishes, unpublishes, restores and archives them. Agency: their brands.
 */
@Controller('pages')
export class PagesController {
  constructor(@Inject(PagesService) private readonly pages: PagesService) {}

  @Get('options')
  @RequirePermission('content:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.pages.options(company);
  }

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.pages.list(company);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.pages.create(company, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pages.get(company, id);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pages.update(company, id, body);
  }

  @Post(':id/preview')
  @HttpCode(200)
  @RequirePermission('content:view')
  preview(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pages.preview(company, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('content:edit')
  publish(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pages.publish(company, id);
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  @RequirePermission('content:edit')
  unpublish(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pages.unpublish(company, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('content:edit')
  restore(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pages.restore(company, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('content:edit')
  archive(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pages.archive(company, id);
  }

  @Get(':id/versions/:version')
  @RequirePermission('content:view')
  version(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('version') version: string) {
    return this.pages.version(company, id, version);
  }
}

/** M08-02: custom domains of the landing pages. */
@Controller('pages-domains')
export class PageDomainsController {
  constructor(@Inject(PageDomainsService) private readonly domains: PageDomainsService) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.domains.list(company);
  }

  @Post()
  @RequirePermission('content:edit')
  add(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.domains.add(company, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.domains.get(company, id);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.domains.update(company, id, body);
  }

  @Post(':id/check')
  @HttpCode(200)
  @RequirePermission('content:edit')
  check(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.domains.check(company, id);
  }

  @Post(':id/mock-dns')
  @HttpCode(200)
  @RequirePermission('content:edit')
  mockDns(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.domains.publishMockDns(company, id);
  }

  @Delete(':id')
  @RequirePermission('content:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.domains.remove(company, id);
  }
}

/** M08-03: pop-ups. */
@Controller('popups')
export class PopupsController {
  constructor(@Inject(PopupsService) private readonly popups: PopupsService) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.popups.list(company);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.popups.create(company, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.popups.get(company, id);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.popups.update(company, id, body);
  }

  @Post(':id/preview')
  @HttpCode(200)
  @RequirePermission('content:view')
  preview(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.popups.preview(company, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.popups.setStatus(company, id, body);
  }

  @Post(':id/winner')
  @HttpCode(200)
  @RequirePermission('content:edit')
  winner(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.popups.pickWinner(company, id, body);
  }
}

/**
 * M08-02 / M08-03: what the web app's public routes ask for (no sign-in). Pages and pop-up frames
 * come back as JSON { html, csp }; the web app serves them with that policy.
 */
@Controller('public')
export class PublicPagesController {
  constructor(@Inject(PagesPublicService) private readonly pages: PagesPublicService) {}

  @Get('pages/:site/:page')
  @Public()
  byPath(@Req() request: Request, @Param('site') site: string, @Param('page') page: string, @Query('count') count?: string, @Headers('user-agent') userAgent?: string) {
    return this.pages.byPath(site, page, { ip: clientIp(request), userAgent: userAgent ?? null, count: count === '1' });
  }

  @Get('sites/by-host')
  @Public()
  byHost(@Req() request: Request, @Query('host') host: string, @Query('path') path: string, @Query('count') count?: string, @Headers('user-agent') userAgent?: string) {
    return this.pages.byHost(host, path ?? '/', { ip: clientIp(request), userAgent: userAgent ?? null, count: count === '1' });
  }

  @Get('sites/:siteKey/script')
  @Public()
  script(@Param('siteKey') siteKey: string) {
    return this.pages.scriptConfig(siteKey);
  }

  @Get('sites/:siteKey/hit')
  @Public()
  async hit(@Req() request: Request, @Param('siteKey') siteKey: string, @Query() query: Record<string, unknown>, @Res() response: Response) {
    await this.pages.hit(siteKey, query, clientIp(request));
    // Nothing comes back but "received" (any site's page may send it; no data is read from it).
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.status(204).end();
  }

  @Get('popups/:id/:variant')
  @Public()
  popup(@Param('id') id: string, @Param('variant') variant: string) {
    return this.pages.popupFrame(id, variant);
  }
}
