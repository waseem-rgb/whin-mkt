// M13-01, M13-02: the ads background job, inside the API every minute (not under tests: they call
// runCompany with a clock). For each company with an ad account or a removal waiting:
// 1. removals: audience members whose consent was withdrawn or who were erased (marked by the
//    database triggers) are removed from the platform's audience (WD-174) — first, every minute;
// 2. the token check (at most every 10 minutes per company): renew short tokens, warn 7 days
//    before a long one ends, mark ended ones "Needs reconnect";
// 3. the daily sync of each connected account from 06:00 company time (WD-171);
// 4. the daily refresh of audiences that refresh by themselves, from 05:00 company time (WD-174);
// 5. M13-03 offline conversions: new events collected every 5 minutes, due uploads sent and retried;
// 6. M13-04 the Ads agent's daily pacing check, from 07:00 company time (for the first Owner).
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsAudiencesService } from './ads-audiences.service.js';
import { AdsConversionsService } from './ads-conversions.service.js';
import { AdsPacingService } from './ads-pacing.service.js';
import { AdsSyncService } from './ads-sync.service.js';
import { onlyActive } from '../platform/site-settings.js';

export const ADS_TICK_SECONDS = 60;
const TOKEN_CHECK_EVERY_MS = 10 * 60_000;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

export type AdsRunResult = { removed: number; synced: number; refreshed: number; uploads: number; paced: boolean };

@Injectable()
export class AdsJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AdsJob');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private readonly tokensCheckedAt = new Map<string, number>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AdsAccountsService) private readonly accounts: AdsAccountsService,
    @Inject(AdsSyncService) private readonly sync: AdsSyncService,
    @Inject(AdsAudiencesService) private readonly audiences: AdsAudiencesService,
    @Inject(AdsConversionsService) private readonly conversions: AdsConversionsService,
    @Inject(AdsPacingService) private readonly pacing: AdsPacingService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.runEverywhere()
        .catch((error: Error) => this.logger.warn(`Ads run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 9_000).unref();
    this.timer = setInterval(run, ADS_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runEverywhere(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT ads.companies_with_work() AS id'))).rows);
    for (const { id } of rows) await this.runCompany(id, now).catch((error: Error) => this.logger.warn(`Ads run failed for a company: ${error.message.split('\n')[0]}`));
  }

  /** One company's run (tests call it with a clock). */
  async runCompany(tenantId: string, now = new Date(), options: { tokens?: boolean; collect?: boolean } = {}): Promise<AdsRunResult> {
    const result: AdsRunResult = { removed: 0, synced: 0, refreshed: 0, uploads: 0, paced: false };
    result.removed = (await this.audiences.processRechecks(tenantId, now)).removed;
    if (options.tokens ?? now.getTime() - (this.tokensCheckedAt.get(tenantId) ?? 0) >= TOKEN_CHECK_EVERY_MS) {
      this.tokensCheckedAt.set(tenantId, now.getTime());
      await this.accounts.checkTokens(tenantId, now);
    }
    for (const accountId of await this.sync.due(tenantId, now)) {
      await this.sync.syncAccount(tenantId, accountId, 'daily', now).catch((error: Error) => this.logger.warn(`Ad account sync failed: ${error.message.split('\n')[0]}`));
      result.synced += 1;
    }
    result.refreshed = await this.audiences.dailyRefresh(tenantId, now);
    result.uploads = (await this.conversions.run(tenantId, now, { collect: options.collect }).catch((error: Error) => {
      this.logger.warn(`Offline conversions failed: ${error.message.split('\n')[0]}`);
      return [];
    })).length;
    if (await this.pacing.dailyDue(tenantId, now)) {
      const owner = await this.pacing.ownerOf(tenantId);
      if (owner) {
        await this.pacing.check(owner, 'daily', now).catch((error: Error) => this.logger.warn(`Pacing check failed: ${error.message.split('\n')[0]}`));
        result.paced = true;
      }
    }
    return result;
  }
}
