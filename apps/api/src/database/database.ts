import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { APP_CONFIG } from '../config.module.js';
import type { AppConfig } from '../config.js';

/**
 * The API's connection pool (logged in as whinmkt_app). Company data is only ever read inside
 * `inTenant`, which sets app.tenant_id for that transaction so row-level security applies.
 */
@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool: pg.Pool;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.pool = new pg.Pool({ connectionString: config.databaseAppUrl, max: 10 });
    // A dropped idle connection must not stop the API; the next query gets a new one.
    this.pool.on('error', () => {});
  }

  /** True when the database answers within a short time. */
  async isReachable(timeoutMs = 2000): Promise<boolean> {
    const check = this.pool.query('SELECT 1').then(
      () => true,
      () => false,
    );
    const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs));
    return Promise.race([check, timeout]);
  }

  /** Runs `work` in one transaction for one company (tenant). */
  async inTenant<T>(tenantId: string, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
