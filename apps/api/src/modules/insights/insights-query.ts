// M25-02, M25-03 (WD-239): runs a query for one company. Every query (composed by the semantic
// layer, or written by the AI) first passes the checker (sql-guard.ts); then, in its own
// transaction with the company set (row-level security), it switches to the whinmkt_insights role
// (only the insights views and their columns), makes the transaction read-only, sets the search
// path to insights, a statement time-out, a memory and temporary-file limit (work_mem,
// temp_file_limit; fix round 1), and refuses a plan whose estimated cost is over the limit
// (EXPLAIN). The rows are cut at the row limit and the answer says so; an answer over the byte
// limit (1 MB, measured in the database before any row is sent) is refused (fix round 1).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { checkSql, type SqlRefusal } from './sql-guard.js';

export type Row = { key: string; label: string; currency: string | null; value: string | null };
export type QueryRows = { rows: Row[]; truncated: boolean };
export type FreeRows = { columns: string[]; rows: Record<string, string | null>[]; truncated: boolean; views: string[] };

export const INSIGHTS_ROLE = 'whinmkt_insights';
/** Tests may lower them. */
export const QUERY_LIMITS = { timeoutMs: 5000, rowLimit: 1000, costLimit: 2_000_000, workMem: '16MB', tempFileLimit: '100MB', maxBytes: 1_000_000 };
/** The limits shown in "Show working". */
export const SHOWN_LIMITS = () => ({ timeoutMs: QUERY_LIMITS.timeoutMs, rowLimit: QUERY_LIMITS.rowLimit, costLimit: QUERY_LIMITS.costLimit });

export class SqlRefused extends ApiError {
  constructor(readonly reason: SqlRefusal | 'permission' | 'read_only' | 'invalid') {
    super(400, 'insights_sql_refused', [], {}, { reason });
  }
}

@Injectable()
export class InsightsQueryRunner {
  constructor(@Inject(Database) private readonly database: Database) {}

  limits() {
    return { role: INSIGHTS_ROLE, ...SHOWN_LIMITS() };
  }

  /** A semantic-layer query (its own $n values). */
  async run(tenantId: string, sql: string, params: unknown[]): Promise<QueryRows> {
    const check = checkSql(sql, { allowParams: true });
    if (!check.ok) throw new SqlRefused(check.reason);
    const result = await this.execute(tenantId, check.sql, params);
    return { rows: result.rows as Row[], truncated: result.truncated };
  }

  /** AI-written SQL: no parameters; any columns (as text). */
  async runFree(tenantId: string, sql: string, rowLimit = 200): Promise<FreeRows> {
    const check = checkSql(sql);
    if (!check.ok) throw new SqlRefused(check.reason);
    const result = await this.execute(tenantId, check.sql, [], rowLimit);
    const rows = result.rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === null || value === undefined ? null : value instanceof Date ? value.toISOString() : String(value)])));
    return { columns: result.columns, rows, truncated: result.truncated, views: check.views };
  }

  /**
   * The database side, after the checker (tests call it straight to prove the second wall holds).
   * Errors: time-out → insights_query_timeout; over the cost limit → insights_query_too_costly;
   * no right / read-only / unknown name → insights_sql_refused.
   */
  async execute(tenantId: string, sql: string, params: unknown[], rowLimit = QUERY_LIMITS.rowLimit): Promise<{ columns: string[]; rows: Record<string, unknown>[]; truncated: boolean }> {
    return this.database.inTenant(tenantId, async (client) => {
      // Memory per sort or hash, and temporary files, are capped for this transaction. Set while
      // still the API role: it may set temp_file_limit (migration 1772450000000); the query role
      // may not change either (no SET, no set_config).
      await client.query(`SELECT set_config('work_mem', $1, true), set_config('temp_file_limit', $2, true)`, [QUERY_LIMITS.workMem, QUERY_LIMITS.tempFileLimit]);
      await client.query(`SET LOCAL ROLE ${INSIGHTS_ROLE}`);
      await client.query(`SET LOCAL transaction_read_only = on`);
      await client.query(`SET LOCAL search_path = insights`);
      await client.query(`SELECT set_config('statement_timeout', $1, true)`, [String(QUERY_LIMITS.timeoutMs)]);
      try {
        const plan = await client.query<{ 'QUERY PLAN': [{ Plan: { 'Total Cost': number } }] }>(`EXPLAIN (FORMAT JSON) ${sql}`, params);
        const cost = plan.rows[0]?.['QUERY PLAN'][0]?.Plan['Total Cost'] ?? 0;
        if (cost > QUERY_LIMITS.costLimit) throw new ApiError(422, 'insights_query_too_costly', [], {}, { cost: Math.round(cost), limit: QUERY_LIMITS.costLimit });
        // The rows (one over the limit, to know they were cut) are kept in the database and measured
        // there; when they are over the byte limit only one empty row with the size comes back.
        // Each row gets its place and the size as the two last columns.
        const result = await client.query<unknown[]>({
          text: `WITH r AS MATERIALIZED (SELECT q.*, row_number() OVER () AS whin_place__ FROM (SELECT * FROM (${sql}) AS q LIMIT ${rowLimit + 1}) AS q),
                      s AS (SELECT coalesce(sum(octet_length(r::text)), 0) AS whin_bytes__ FROM r)
                 SELECT r.*, s.whin_bytes__ FROM s LEFT JOIN r ON s.whin_bytes__ <= ${Math.floor(QUERY_LIMITS.maxBytes)} ORDER BY r.whin_place__`,
          values: params,
          rowMode: 'array',
        });
        const fields = result.fields.slice(0, -2);
        const bytes = Number(result.rows[0]?.at(-1) ?? 0);
        if (bytes > QUERY_LIMITS.maxBytes) throw new ApiError(422, 'insights_answer_too_large', [], {}, { bytes, limit: QUERY_LIMITS.maxBytes });
        // No rows: the one row left over from the join has no place.
        const rows = result.rows
          .filter((row) => row.at(-2) !== null)
          .map((row) => {
            const out: Record<string, unknown> = {};
            fields.forEach((field, index) => (out[field.name] = row[index]));
            return out;
          });
        return { columns: fields.map((field) => field.name), rows: rows.slice(0, rowLimit), truncated: rows.length > rowLimit };
      } catch (error) {
        throw mapError(error);
      }
    });
  }
}

function mapError(error: unknown): unknown {
  if (error instanceof ApiError) return error;
  const code = (error as pg.DatabaseError).code;
  if (code === '57014') return new ApiError(422, 'insights_query_timeout');
  // Over temp_file_limit (53400) or out of memory (53200): too much data at once.
  if (code === '53400' || code === '53200') return new ApiError(422, 'insights_query_too_costly');
  if (code === '42501') return new SqlRefused('permission');
  if (code === '25006') return new SqlRefused('read_only');
  // Syntax, unknown column or function, wrong type: the query was not usable.
  if (typeof code === 'string' && (code.startsWith('42') || code.startsWith('22'))) return new SqlRefused('invalid');
  return error;
}
