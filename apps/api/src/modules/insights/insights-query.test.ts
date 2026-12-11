// M25-03: the database side of safe queries. A query only ever sees its own company's rows (row-
// level security), runs as whinmkt_insights (no other table, no personal columns, read-only), and
// is stopped by the cost limit, the time-out and the row limit.
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInsightsFixture, EXPECTED, type InsightsFixture } from '../../../test/insights-fixture.js';
import { DESERT_BLOOM_ID, LOTUS_ID } from '../../../test/sample-data.js';
import { asAdmin, createTestApp } from '../../../test/test-app.js';
import { ApiError } from '../../errors/api-error.js';
import { InsightsQueryRunner, QUERY_LIMITS, SqlRefused } from './insights-query.js';
import { INSIGHTS_VIEW_COLUMNS, INSIGHTS_VIEWS } from './sql-guard.js';

const MARCH_LEADS = "SELECT count(*) AS n FROM insights.leads WHERE created_at >= '2023-03-01' AND created_at < '2023-04-01'";

async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ran';
  } catch (error) {
    if (error instanceof SqlRefused) return `refused:${error.reason}`;
    if (error instanceof ApiError) return error.code;
    throw error;
  }
}

describe('M25-03 safe queries in the database', () => {
  let app: INestApplication;
  let runner: InsightsQueryRunner;
  let fixture: InsightsFixture;
  const saved = { ...QUERY_LIMITS };

  beforeAll(async () => {
    app = await createTestApp();
    runner = app.get(InsightsQueryRunner);
    fixture = await createInsightsFixture();
  }, 60_000);

  afterAll(async () => {
    Object.assign(QUERY_LIMITS, saved);
    await fixture?.remove();
    await app?.close();
  });

  it('each company counts only its own rows, even with the same SQL', async () => {
    const lotus = await runner.runFree(LOTUS_ID, MARCH_LEADS);
    const desert = await runner.runFree(DESERT_BLOOM_ID, MARCH_LEADS);
    expect(lotus.rows).toEqual([{ n: EXPECTED.leads }]);
    expect(desert.rows).toEqual([{ n: EXPECTED.desertLeads }]);
    // Naming the other company's brand finds nothing.
    const other = await runner.runFree(DESERT_BLOOM_ID, `SELECT count(*) AS n FROM insights.leads l JOIN insights.brands b ON b.id = l.brand_id WHERE b.name = '${fixture.brandName}'`);
    expect(other.rows).toEqual([{ n: '0' }]);
    // A company that does not exist sees nothing at all.
    expect((await runner.runFree('00000000-0000-4000-8000-0000000000ff', 'SELECT count(*) AS n FROM insights.leads')).rows).toEqual([{ n: '0' }]);
  });

  it('the checker refuses writes, DDL, more statements and function escapes before the database', async () => {
    expect(await refusal(runner.runFree(LOTUS_ID, 'DELETE FROM insights.leads'))).toBe('refused:not_select');
    expect(await refusal(runner.runFree(LOTUS_ID, 'DROP TABLE pipeline.records'))).toBe('refused:not_select');
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT 1; DELETE FROM pipeline.records'))).toBe('refused:multiple_statements');
    expect(await refusal(runner.runFree(LOTUS_ID, `SELECT set_config('app.tenant_id', '${DESERT_BLOOM_ID}', true) AS x, count(*) FROM insights.leads`))).toBe('refused:forbidden_function');
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT email FROM contacts.contacts'))).toBe('refused:relation_not_allowed');
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT * FROM pg_catalog.pg_roles'))).toBe('refused:system_catalog');
    // Nothing changed.
    expect((await runner.runFree(LOTUS_ID, MARCH_LEADS)).rows).toEqual([{ n: EXPECTED.leads }]);
  });

  it('second wall: even past the checker, the role reads only the insights views, read-only', async () => {
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT count(*) FROM pipeline.records', []))).toBe('refused:permission');
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT email FROM contacts.contacts', []))).toBe('refused:permission');
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT title FROM pipeline.records', []))).toBe('refused:permission');
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT word FROM insights.metric_words', []))).toBe('refused:permission');
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT * FROM identity.users', []))).toBe('refused:permission');
    // Unqualified names resolve to the insights views only.
    expect((await runner.execute(LOTUS_ID, "SELECT count(*) AS n FROM leads WHERE created_at >= '2023-03-01' AND created_at < '2023-04-01'", [])).rows).toEqual([{ n: '4' }]);
    // A write never runs: the transaction is read-only (and the role has no write right).
    const role = await asAdmin(async (client) => (await client.query(`SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'whinmkt_insights'`)).rows[0]);
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: false });
    const writes = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'whinmkt_insights' AND privilege_type <> 'SELECT'`)).rows[0].n);
    expect(writes).toBe(0);
  });

  it('fix round 1: the checker\'s column allow-list is exactly the insights views\' columns', async () => {
    const { rows } = await asAdmin((client) =>
      client.query<{ view: string; columns: string[] }>(
        `SELECT c.table_name AS view, array_agg(c.column_name::text ORDER BY c.ordinal_position) AS columns
           FROM information_schema.columns c JOIN information_schema.views v ON v.table_schema = c.table_schema AND v.table_name = c.table_name
          WHERE c.table_schema = 'insights' GROUP BY c.table_name ORDER BY c.table_name`,
      ),
    );
    expect(rows.map((row) => row.view)).toEqual([...INSIGHTS_VIEWS].sort());
    for (const row of rows) expect([...row.columns].sort(), row.view).toEqual([...INSIGHTS_VIEW_COLUMNS[row.view as keyof typeof INSIGHTS_VIEW_COLUMNS]].sort());
    // A field-style call the checker now refuses would have run (the database wall alone held it to the views).
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT b.row_to_json FROM insights.brands b'))).toBe('refused:column_not_allowed');
  });

  it('fix round 1: memory and temporary-file limits hold for the query, which cannot raise them', async () => {
    const settings = await runner.execute(LOTUS_ID, "SELECT current_setting('work_mem') AS work_mem, current_setting('temp_file_limit') AS temp_file_limit, current_user AS who", []);
    expect(settings.rows).toEqual([{ work_mem: '16MB', temp_file_limit: '100MB', who: 'whinmkt_insights' }]);
    // Past the checker, the query role still may not raise temp_file_limit.
    expect(await refusal(runner.execute(LOTUS_ID, "SELECT set_config('temp_file_limit', '-1', true) AS x", []))).toBe('refused:permission');
    // A sort that needs more temporary files than allowed stops with "too much data at once".
    QUERY_LIMITS.workMem = '64kB';
    QUERY_LIMITS.tempFileLimit = '64kB';
    expect(await refusal(runner.execute(LOTUS_ID, 'SELECT md5(g::text) AS k FROM generate_series(1, 200000) AS g ORDER BY 1', [], 10))).toBe('insights_query_too_costly');
    Object.assign(QUERY_LIMITS, saved);
    // The role keeps the same limits for any session that runs as it.
    const role = await asAdmin(async (client) => (await client.query<{ config: string[] }>(`SELECT rolconfig AS config FROM pg_roles WHERE rolname = 'whinmkt_insights'`)).rows[0]!.config);
    expect(role).toEqual(expect.arrayContaining(['temp_file_limit=100MB', 'work_mem=16MB']));
  });

  it('fix round 1: an answer over the byte limit is refused before any row is sent', async () => {
    // string_agg over the views makes one large value.
    const big = "SELECT string_agg(a.name || b.name, ',') AS s FROM insights.campaigns a, insights.campaigns b";
    const ok = await runner.runFree(LOTUS_ID, big);
    expect(ok.rows).toHaveLength(1);
    const size = Buffer.byteLength(ok.rows[0]!.s ?? '');
    expect(size).toBeGreaterThan(100);
    QUERY_LIMITS.maxBytes = Math.floor(size / 2);
    expect(await refusal(runner.runFree(LOTUS_ID, big))).toBe('insights_answer_too_large');
    // Small answers (and no rows at all) still come back, columns kept.
    expect((await runner.runFree(LOTUS_ID, MARCH_LEADS)).rows).toEqual([{ n: EXPECTED.leads }]);
    const none = await runner.runFree(LOTUS_ID, "SELECT id, name AS n FROM insights.campaigns WHERE name = 'no such campaign'");
    expect(none).toMatchObject({ columns: ['id', 'n'], rows: [], truncated: false });
    Object.assign(QUERY_LIMITS, saved);
  });

  it('limits: cost (EXPLAIN), time-out and rows', async () => {
    QUERY_LIMITS.costLimit = 1;
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT count(*) FROM insights.leads'))).toBe('insights_query_too_costly');
    QUERY_LIMITS.costLimit = saved.costLimit * 1000;
    QUERY_LIMITS.timeoutMs = 1;
    expect(await refusal(runner.runFree(LOTUS_ID, 'SELECT count(*) FROM insights.leads a, insights.leads b, insights.leads c, insights.spend d'))).toBe('insights_query_timeout');
    Object.assign(QUERY_LIMITS, saved);
    const cut = await runner.runFree(LOTUS_ID, 'SELECT id FROM insights.leads', 2);
    expect(cut.rows).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    expect(cut.columns).toEqual(['id']);
  });
});
