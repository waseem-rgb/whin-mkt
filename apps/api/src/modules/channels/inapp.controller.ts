import { Body, Controller, Get, HttpCode, Inject, Options, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { InAppService } from './inapp.service.js';

/** M20-06: Campaigns › In-app messages (campaigns:view reads; content:edit changes, audited). */
@Controller('inapp/messages')
export class InAppController {
  constructor(@Inject(InAppService) private readonly inapp: InAppService) {}

  @Get('options')
  @RequirePermission('campaigns:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.inapp.options(company);
  }

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId?: string) {
    return this.inapp.list(company, brandId);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.inapp.create(company, body);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inapp.update(company, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  status(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inapp.setStatus(company, id, body);
  }
}

/** M20-06: the SDK's in-app endpoints (write key; any site or app may call them). */
@Controller('public/cdp')
export class PublicInAppController {
  constructor(@Inject(InAppService) private readonly inapp: InAppService) {}

  private cors(response: Response): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.setHeader('Access-Control-Max-Age', '600');
  }

  private meta(request: Request) {
    const ip = request.headers[CLIENT_IP_HEADER];
    const auth = request.headers.authorization;
    const agent = request.headers['user-agent'];
    return { authorization: typeof auth === 'string' ? auth : undefined, clientIp: typeof ip === 'string' ? ip : null, userAgent: typeof agent === 'string' ? agent : null };
  }

  @Options(['in-app', 'in-app-event'])
  @Public()
  preflight(@Res() response: Response) {
    this.cors(response);
    response.status(204).end();
  }

  @Post('in-app')
  @Public()
  @HttpCode(200)
  fetch(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.cors(response);
    return this.inapp.fetch(body, this.meta(request));
  }

  @Post('in-app-event')
  @Public()
  @HttpCode(200)
  event(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.cors(response);
    return this.inapp.event(body, this.meta(request));
  }
}
