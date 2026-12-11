import { Body, Controller, Delete, Get, HttpCode, Inject, Options, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { CdpIngestService } from './ingest.service.js';
import { CdpSourcesService } from './sources.service.js';

/** M21-01 Settings › Data sources: integrations:view reads; integrations:manage makes, changes and revokes keys. */
@Controller('cdp')
export class CdpController {
  constructor(@Inject(CdpSourcesService) private readonly sources: CdpSourcesService) {}

  @Get('sources')
  @RequirePermission('integrations:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.sources.list(company);
  }

  @Post('sources')
  @RequirePermission('integrations:manage')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sources.create(company, body);
  }

  @Put('sources/:id')
  @RequirePermission('integrations:manage')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.sources.update(company, id, body);
  }

  @Delete('sources/:id')
  @RequirePermission('integrations:manage')
  revoke(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sources.revoke(company, id);
  }

  @Get('sources/:id/events')
  @RequirePermission('integrations:view')
  recent(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sources.recent(company, id);
  }
}

function header(request: Request, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * M21-01 the public Events API: POST /v1/public/cdp/events (one event) and /batch (up to 100). The
 * write key is the only key (no cookie), so these two addresses are exempt from the same-origin
 * guard and answer CORS for browsers (WD-246). The body is read as text (JSON, or JSON sent as
 * text/plain by a browser beacon), at most 500 KB.
 */
@Controller('public/cdp')
export class PublicCdpController {
  constructor(@Inject(CdpIngestService) private readonly ingest: CdpIngestService) {}

  private cors(request: Request, response: Response): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.setHeader('Access-Control-Max-Age', '600');
  }

  @Options(['events', 'batch'])
  @Public()
  preflight(@Req() request: Request, @Res() response: Response) {
    this.cors(request, response);
    response.status(204).end();
  }

  @Post(['events', 'batch'])
  @Public()
  @HttpCode(200)
  async post(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.cors(request, response);
    return this.ingest.ingest(body, {
      authorization: header(request, 'authorization'),
      origin: header(request, 'origin'),
      privacySignal: header(request, 'sec-gpc') === '1' || header(request, 'dnt') === '1',
      // Set by the client-IP middleware from the connection (or the trusted web proxy), never the caller.
      clientIp: header(request, CLIENT_IP_HEADER) ?? '',
    });
  }
}
