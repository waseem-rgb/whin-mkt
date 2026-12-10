// M16-01: the survey worker. Runs inside the API every 60 seconds (never under tests: they call the
// sender with their own clock) for each company with an active after-delivery or quarterly survey.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { SurveySenderService } from './survey-sender.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';

export const SURVEY_TICK_SECONDS = 60;

@Injectable()
export class SurveyWorker implements OnModuleInit {
  private readonly logger = new Logger('SurveyWorker');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SurveySenderService) private readonly sender: SurveySenderService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'surveys.run', everyMs: SURVEY_TICK_SECONDS * 1000, firstAfterMs: 15_000, run: () => this.tick() });
  }

  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT surveys.companies_with_work() AS id')).rows);
    for (const { id } of rows) {
      await this.sender.runCompany(id, now).catch((error: Error) => this.logger.warn(`Survey run of a company failed: ${error.message.split('\n')[0]}`));
    }
  }
}
