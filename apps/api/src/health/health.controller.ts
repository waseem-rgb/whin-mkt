import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Database } from '../database/database.js';
import { Public } from '../modules/identity/session-context.js';

export const APP_NAME = 'whin-mkt-api';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** The process is up (no dependency is touched). */
  @Get('live')
  live(): { status: 'live'; app: string } {
    return { status: 'live', app: APP_NAME };
  }

  /** Ready for traffic: the database answers. 503 names the failing parts and nothing else. */
  @Get(['', 'ready'])
  async ready(
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ status: 'ok'; app: string; checks: { database: 'ok' } } | { status: 'not_ready'; failing: string[] }> {
    if (await this.database.isReachable()) {
      return { status: 'ok', app: APP_NAME, checks: { database: 'ok' } };
    }
    response.status(503);
    return { status: 'not_ready', failing: ['database'] };
  }
}
