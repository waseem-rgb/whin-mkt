// M15: the loyalty worker. Runs inside the API every 60 seconds (never under tests: they call the
// engine with their own clock) for each company with an active programme: new purchases and
// refunds, WHIN-Finance invoices and credit notes when that is the source, reward credit notes,
// and once a company-local day expiry, warnings, tiers and old codes.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { LoyaltyEngine } from './loyalty-engine.service.js';
import { onlyActive } from '../platform/site-settings.js';

export const LOYALTY_TICK_SECONDS = 60;

@Injectable()
export class LoyaltyWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('LoyaltyWorker');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(LoyaltyEngine) private readonly engine: LoyaltyEngine,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.tick()
        .catch((error: Error) => this.logger.warn(`Loyalty run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 12_000).unref();
    this.timer = setInterval(run, LOYALTY_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT loyalty.companies_with_work() AS id')).rows);
    for (const { id } of rows) {
      await this.engine.runCompany(id, now).catch((error: Error) => this.logger.warn(`Loyalty run of a company failed: ${error.message.split('\n')[0]}`));
    }
  }
}
