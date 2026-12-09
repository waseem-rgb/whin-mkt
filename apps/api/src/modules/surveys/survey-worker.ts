// M16-01: the survey worker. Runs inside the API every 60 seconds (never under tests: they call the
// sender with their own clock) for each company with an active after-delivery or quarterly survey.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { SurveySenderService } from './survey-sender.service.js';
import { onlyActive } from '../platform/site-settings.js';

export const SURVEY_TICK_SECONDS = 60;

@Injectable()
export class SurveyWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('SurveyWorker');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SurveySenderService) private readonly sender: SurveySenderService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.tick()
        .catch((error: Error) => this.logger.warn(`Survey run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 15_000).unref();
    this.timer = setInterval(run, SURVEY_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT surveys.companies_with_work() AS id')).rows);
    for (const { id } of rows) {
      await this.sender.runCompany(id, now).catch((error: Error) => this.logger.warn(`Survey run of a company failed: ${error.message.split('\n')[0]}`));
    }
  }
}
