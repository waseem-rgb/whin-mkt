import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { BackgroundLoopsService, type WorkerStatus } from '../background/background-loops.service.js';
import { Database } from '../database/database.js';
import { Public } from '../modules/identity/session-context.js';

export const APP_NAME = 'whin-mkt-api';

@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BackgroundLoopsService) private readonly loops: BackgroundLoopsService,
  ) {}

  /** The process is up (no dependency is touched). */
  @Get('live')
  live(): { status: 'live'; app: string } {
    return { status: 'live', app: APP_NAME };
  }

  /**
   * Ready for traffic: the database answers. 503 names the failing parts and nothing else.
   * M19-05: also says whether the workers run (shown, not required: the API serves without them).
   */
  @Get(['', 'ready'])
  async ready(
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ status: 'ok'; app: string; checks: { database: 'ok'; worker: WorkerStatus['status'] } } | { status: 'not_ready'; failing: string[] }> {
    if (await this.database.isReachable()) {
      const worker = await this.loops.workerStatus().then((status) => status.status, () => 'stale' as const);
      return { status: 'ok', app: APP_NAME, checks: { database: 'ok', worker } };
    }
    response.status(503);
    return { status: 'not_ready', failing: ['database'] };
  }

  /** M19-05: the workers' loops (counts only). 503 when a loop is overdue or the job loop stopped. */
  @Get('worker')
  async worker(@Res({ passthrough: true }) response: Response): Promise<WorkerStatus> {
    const status = await this.loops.workerStatus().catch((): WorkerStatus => ({ status: 'stale', loops: 0, overdue: 0, jobsLastRunSecondsAgo: null }));
    if (status.status !== 'ok') response.status(503);
    return status;
  }
}
