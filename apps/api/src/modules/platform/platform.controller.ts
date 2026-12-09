import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { Public } from '../identity/session-context.js';
import { PlatformAdminGuard, type RequestWithPlatformAdmin } from './platform-admin.guard.js';
import { PlatformService } from './platform.service.js';

function actorOf(request: RequestWithPlatformAdmin) {
  const ip = request.headers[CLIENT_IP_HEADER];
  return { ...request.platformAdmin!, ip: typeof ip === 'string' ? ip : null };
}

/** /v1/platform/*: platform admins only (404 for everyone else, PlatformAdminGuard). */
@Controller('platform')
@Public()
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(@Inject(PlatformService) private readonly platform: PlatformService) {}

  @Get('overview')
  overview() {
    return this.platform.overview();
  }

  @Put('sign-up')
  setSignUp(@Body() body: unknown, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.setSignUp(body, actorOf(request));
  }

  @Get('companies')
  companies() {
    return this.platform.companies();
  }

  @Get('companies/:id')
  company(@Param('id') id: string) {
    return this.platform.company(id);
  }

  @Put('companies/:id/status')
  setStatus(@Param('id') id: string, @Body() body: unknown, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.setStatus(id, body, actorOf(request));
  }

  @Delete('companies/:id')
  @HttpCode(200)
  remove(@Param('id') id: string, @Body() body: unknown, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.remove(id, body, actorOf(request));
  }

  @Post('reset')
  @HttpCode(200)
  reset(@Body() body: unknown, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.reset(body, actorOf(request));
  }

  @Get('audit')
  auditLog() {
    return this.platform.auditLog();
  }
}
