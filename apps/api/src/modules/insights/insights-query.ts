// M25-02: runs a composed query for one company in its own read-only transaction, with a time-out
// and a row limit. (M25-03 adds the SQL checker, the restricted role and the cost limit.)
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';

export type Row = { key: string; label: string; currency: string | null; value: string | null };
export type QueryRows = { rows: Row[]; truncated: boolean };

export const QUERY_LIMITS = { timeoutMs: 5000, rowLimit: 1000 };

@Injectable()
export class InsightsQueryRunner {
  constructor(@Inject(Database) private readonly database: Database) {}

  limits() {
    return { role: 'whinmkt_app', costLimit: 0, timeoutMs: QUERY_LIMITS.timeoutMs, rowLimit: QUERY_LIMITS.rowLimit };
  }

  async run(tenantId: string, sql: string, params: unknown[]): Promise<QueryRows> {
    return this.database.inTenant(tenantId, async (client) => {
      await client.query(`SET LOCAL transaction_read_only = on`);
      await client.query(`SELECT set_config('statement_timeout', $1, true)`, [String(QUERY_LIMITS.timeoutMs)]);
      const { rows } = await client.query<Row>(`SELECT * FROM (${sql}) AS q LIMIT ${QUERY_LIMITS.rowLimit + 1}`, params);
      return { rows: rows.slice(0, QUERY_LIMITS.rowLimit), truncated: rows.length > QUERY_LIMITS.rowLimit };
    });
  }
}
