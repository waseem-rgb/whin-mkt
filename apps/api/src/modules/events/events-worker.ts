// M14-02, M14-04: the events worker. Runs inside the API every 15 seconds (never under tests: they
// call runCompany with their own clock). For each company with something due (one database
// function finds them): seats held for payment whose time ran out, paid orders whose confirmation
// and receipt have not gone, payments to give back (late, or for a cancelled event), and ended
// events to follow up.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { FollowUpsService } from './followups.service.js';
import { PaymentsService } from './payments.service.js';
import { onlyActive } from '../platform/site-settings.js';

export const EVENTS_TICK_SECONDS = 15;

@Injectable()
export class EventsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('EventsWorker');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(FollowUpsService) private readonly followUps: FollowUpsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.tick()
        .catch((error: Error) => this.logger.warn(`Events run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 8_000).unref();
    this.timer = setInterval(run, EVENTS_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT events.companies_with_work($1) AS id', [now])).rows);
    for (const { id } of rows) await this.runCompany(id, now);
  }

  async runCompany(tenantId: string, now = new Date()) {
    const payments = await this.payments.runCompany(tenantId, now);
    const followUps = await this.followUps.runCompany(tenantId, now);
    return { ...payments, followUps };
  }
}
