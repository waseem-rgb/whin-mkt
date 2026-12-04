// M17-01, M17-03: the autopilot worker. Runs inside the API every 10 minutes (never under tests:
// they call tick() with their own clock): the weekly plans and outcome reports of companies where
// autopilot is in use, and the daily scoring of every company (first model, monthly retrain,
// drift check).
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { AutopilotService } from './autopilot.service.js';
import { ScoresService } from './scores.service.js';

export const AUTOPILOT_TICK_MINUTES = 10;

@Injectable()
export class AutopilotWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AutopilotWorker');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AutopilotService) private readonly autopilot: AutopilotService,
    @Inject(ScoresService) private readonly scores: ScoresService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.tick()
        .catch((error: Error) => this.logger.warn(`Autopilot run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 30_000).unref();
    this.timer = setInterval(run, AUTOPILOT_TICK_MINUTES * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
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
