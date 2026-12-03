import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { AdLeadsService } from './ad-leads.service.js';
import { MissedCallsService } from './missed-calls.service.js';

function headersOf(request: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(request.headers)) out[name] = Array.isArray(value) ? value[0] : value;
  return out;
}
const rawOf = (request: Request) => (Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0));

/**
 * M08-06: Settings › Ad lead forms. campaigns:view reads the connections, their health and the
 * mapping preview (Agency: their brands only); company:edit connects, maps, pauses, sends a test
 * lead (mock) and polls now.
 */
@Controller('ad-leads/connections')
export class AdLeadsController {
  constructor(@Inject(AdLeadsService) private readonly ads: AdLeadsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.ads.list(company);
  }

  @Post()
  @RequirePermission('company:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.ads.create(company, body);
  }

  @Get(':id')
  @RequirePermission('campaigns:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.ads.get(company, id);
  }

  @Put(':id')
  @RequirePermission('company:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.ads.update(company, id, body);
  }

  @Post(':id/preview')
  @HttpCode(200)
  @RequirePermission('campaigns:view')
  preview(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.ads.preview(company, id, body);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermission('company:edit')
  test(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.ads.sendTest(company, id, body);
  }

  @Post(':id/poll')
  @HttpCode(200)
  @RequirePermission('company:edit')
  poll(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.ads.pollNow(company, id);
  }
}

/** M08-08: Settings › Ad lead forms › Missed-call numbers (same rights as the connections). */
@Controller('missed-calls/numbers')
export class MissedCallsController {
  constructor(@Inject(MissedCallsService) private readonly calls: MissedCallsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.calls.list(company);
  }

  @Post()
  @RequirePermission('company:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.calls.create(company, body);
  }

  @Put(':id')
  @RequirePermission('company:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.calls.update(company, id, body);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermission('company:edit')
  test(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.calls.sendTest(company, id, body);
  }
}

/**
 * M08-06: the ad platforms' webhooks. No session and no same-origin check (another server posts
 * them): the platform's own signature over the raw body is the proof (app-setup.ts and
 * security/same-origin.ts list the exemption). GET answers Meta's and LinkedIn's subscription check.
 */
@Controller('public/ad-leads')
export class PublicAdLeadsController {
  constructor(@Inject(AdLeadsService) private readonly ads: AdLeadsService) {}

  @Public()
  @Get(':id')
  async handshake(@Param('id') id: string, @Query() query: Record<string, unknown>, @Res() response: Response) {
    const answer = await this.ads.handshake(id, query);
    response.status(200).type(answer.type === 'json' ? 'application/json' : 'text/plain').send(answer.body);
  }

  @Public()
  @Post(':id')
  @HttpCode(200)
  receive(@Param('id') id: string, @Req() request: Request) {
    const headers = headersOf(request);
    return this.ads.receive(id, rawOf(request), headers, headers[CLIENT_IP_HEADER] ?? null);
  }
}

/** M08-08: the telephony provider's missed-call webhook (signed; same exemption). */
@Controller('public/missed-calls')
export class PublicMissedCallsController {
  constructor(@Inject(MissedCallsService) private readonly calls: MissedCallsService) {}

  @Public()
  @Post(':id')
  @HttpCode(200)
  receive(@Param('id') id: string, @Req() request: Request) {
    const headers = headersOf(request);
    return this.calls.receive(id, rawOf(request), headers, headers[CLIENT_IP_HEADER] ?? null);
  }
}
