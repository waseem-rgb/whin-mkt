// M17-01, M17-03: the autopilot worker. Runs inside the API every 10 minutes (never under tests:
// they call tick() with their own clock): the weekly plans and outcome reports of companies where
// autopilot is in use, and the daily scoring of every company (first model, monthly retrain,
// drift check).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { AutopilotService } from './autopilot.service.js';
import { ScoresService } from './scores.service.js';
import { registerLoop } from '../../background/loops.js';

export const AUTOPILOT_TICK_MINUTES = 10;

@Injectable()
export class AutopilotWorker implements OnModuleInit {
  private readonly logger = new Logger('AutopilotWorker');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AutopilotService) private readonly autopilot: AutopilotService,
    @Inject(ScoresService) private readonly scores: ScoresService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'autopilot.run', everyMs: AUTOPILOT_TICK_MINUTES * 60_000, firstAfterMs: 30_000, run: () => this.tick() });
  }

  async tick(now = new Date()): Promise<void> {
    await this.autopilot.tick(now);
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT predict.companies() AS id');
    for (const { id } of rows) {
      try {
        if (await this.scores.due(id, now)) await this.scores.runCompany(id, now);
      } catch (error) {
        this.logger.warn(`Scoring of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
  }
}
