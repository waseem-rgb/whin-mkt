import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { Public } from '../identity/session-context.js';
import { BeforeAuthenticator, PlatformAdminGuard, type RequestWithPlatformAdmin } from './platform-admin.guard.js';
import { PlatformService } from './platform.service.js';
import { BackgroundLoopsService } from '../../background/background-loops.service.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';

function actorOf(request: RequestWithPlatformAdmin) {
  const ip = request.headers[CLIENT_IP_HEADER];
  return { ...request.platformAdmin!, ip: typeof ip === 'string' ? ip : null };
}

/** /v1/platform/*: platform admins only (404 for everyone else, PlatformAdminGuard). */
@Controller('platform')
@Public()
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(
    @Inject(PlatformService) private readonly platform: PlatformService,
    @Inject(BackgroundLoopsService) private readonly background: BackgroundLoopsService,
    @Inject(EventLogService) private readonly eventLog: EventLogService,
  ) {}

  /** Whether an authenticator is set up, and whether this session passed it. */
  @Get('authenticator')
  @BeforeAuthenticator()
  authenticator(@Req() request: RequestWithPlatformAdmin) {
    return this.platform.authenticatorStatus(request.platformAdmin!, request.platformSessionId!);
  }

  /** First visit: a new secret, its QR code and the address for authenticator apps. */
  @Post('authenticator/setup')
  @HttpCode(200)
  @BeforeAuthenticator()
  setUpAuthenticator(@Req() request: RequestWithPlatformAdmin) {
    return this.platform.setUpAuthenticator(actorOf(request));
  }

  /** A code from the app: confirms the set-up (first time) and lets this session in. */
  @Post('authenticator/verify')
  @HttpCode(200)
  @BeforeAuthenticator()
  verifyAuthenticator(@Body() body: unknown, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.verifyAuthenticator(body, actorOf(request), request.platformSessionId!);
  }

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

  /** M19-02: the job queue: counts per type, and the waiting, running and failed jobs. */
  @Get('jobs')
  jobs() {
    return this.platform.jobs();
  }

  @Post('jobs/:id/retry')
  @HttpCode(200)
  retryJob(@Param('id') id: string, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.retryJob(id, actorOf(request));
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  cancelJob(@Param('id') id: string, @Req() request: RequestWithPlatformAdmin) {
    return this.platform.cancelJob(id, actorOf(request));
  }

  /** M19-01: every background loop's last run (and whether it is overdue). */
  @Get('background')
  async backgroundLoops() {
    // M19-03: and each event-log subscriber's progress.
    // M19 fix round 1: and the age of the oldest open write transaction (event delivery waits for it).
    // M21-08: and the numbers of the last load-test run (`pnpm load:test`), per kind (cdp, core).
    const [items, subscribers, oldestOpenTransactionSeconds, speedRuns] = await Promise.all([
      this.background.health(),
      this.eventLog.subscriberHealth(),
      this.eventLog.oldestOpenTransactionSeconds(),
      this.platform.lastSpeedRuns(),
    ]);
    return { items, subscribers, oldestOpenTransactionSeconds, speedRuns };
  }
}
