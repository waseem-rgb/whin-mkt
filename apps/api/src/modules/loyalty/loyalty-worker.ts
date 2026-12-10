// M15: the loyalty worker. Runs inside the API every 60 seconds (never under tests: they call the
// engine with their own clock) for each company with an active programme: new purchases and
// refunds, WHIN-Finance invoices and credit notes when that is the source, reward credit notes,
// and once a company-local day expiry, warnings, tiers and old codes.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { LoyaltyEngine } from './loyalty-engine.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';

export const LOYALTY_TICK_SECONDS = 60;

@Injectable()
export class LoyaltyWorker implements OnModuleInit {
  private readonly logger = new Logger('LoyaltyWorker');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(LoyaltyEngine) private readonly engine: LoyaltyEngine,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'loyalty.run', everyMs: LOYALTY_TICK_SECONDS * 1000, firstAfterMs: 12_000, run: () => this.tick() });
  }

  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT loyalty.companies_with_work() AS id')).rows);
    for (const { id } of rows) {
      await this.engine.runCompany(id, now).catch((error: Error) => this.logger.warn(`Loyalty run of a company failed: ${error.message.split('\n')[0]}`));
    }
  }
}
