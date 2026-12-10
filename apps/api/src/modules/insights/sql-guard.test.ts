// M25-03: the SQL checker. Read-only questions over the insights views pass; every write, DDL,
// multi-statement, comment, catalog, other-schema, function escape and hidden-text trick is refused.
import { describe, expect, it } from 'vitest';
import { composeQuery, METRICS, type MetricDef, type Plan, readPlan, resolvePeriod } from './semantic-layer.js';
import { checkSql, INSIGHTS_VIEW_COLUMNS, INSIGHTS_VIEWS } from './sql-guard.js';

const refused = (sql: string) => {
  const result = checkSql(sql);
  return result.ok ? null : result.reason;
};

describe('M25-03 the SQL checker', () => {
  it('lets read-only questions over the insights views through', () => {
    for (const sql of [
      'SELECT count(*) FROM insights.leads',
      'select source, count(*) as n from leads group by source order by n desc limit 5;',
      "WITH x AS (SELECT campaign_id, sum(amount) AS s FROM insights.spend WHERE currency = 'INR' GROUP BY 1) SELECT c.name, x.s FROM x JOIN insights.campaigns c ON c.id = x.campaign_id",
      "SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS m, count(*) FILTER (WHERE won) FROM insights.leads GROUP BY 1",
      "SELECT name FROM insights.campaigns WHERE name ILIKE '%Diwali; DROP TABLE x --%'",
      'SELECT round(100.0 * count(*) FILTER (WHERE opened) / nullif(count(*), 0), 1) FROM insights.email_messages',
      "SELECT b.name, count(*) FROM insights.leads l JOIN insights.brands b ON b.id = l.brand_id WHERE l.created_at >= now() - interval '30 days' GROUP BY b.name",
      'SELECT extract(month from created_at) AS m, count(*) FROM insights.leads GROUP BY 1',
      'SELECT status, count(*) FROM insights.whatsapp_messages GROUP BY status',
    ]) {
      const result = checkSql(sql);
      expect(result.ok, sql).toBe(true);
    }
    expect(checkSql('select count(*) from leads;')).toMatchObject({ ok: true, sql: 'select count(*) from leads', views: ['leads'] });
  });

  it('refuses writes and structure changes', () => {
    expect(refused('DELETE FROM insights.leads')).toBe('not_select');
    expect(refused('UPDATE pipeline.records SET status = 1')).toBe('not_select');
    expect(refused('INSERT INTO x VALUES (1)')).toBe('not_select');
    expect(refused('DROP TABLE pipeline.records')).toBe('not_select');
    expect(refused('TRUNCATE insights.leads')).toBe('not_select');
    expect(refused('GRANT ALL ON pipeline.records TO public')).toBe('not_select');
    expect(refused("SET app.tenant_id = 'x'")).toBe('not_select');
    expect(refused('COPY (SELECT 1) TO STDOUT')).toBe('not_select');
    expect(refused('WITH d AS (DELETE FROM insights.leads RETURNING *) SELECT * FROM d')).toBe('forbidden_word');
    expect(refused('WITH x AS (UPDATE spend.entries SET amount = 0 RETURNING 1) SELECT 1')).toBe('forbidden_word');
    expect(refused('SELECT * INTO copy_of_leads FROM insights.leads')).toBe('forbidden_word');
    expect(refused('SELECT * FROM insights.leads FOR UPDATE')).toBe('forbidden_word');
    expect(refused('SELECT 1 FROM insights.leads; DROP TABLE pipeline.records')).toBe('multiple_statements');
    expect(refused('SELECT 1; SELECT 2;')).toBe('multiple_statements');
    expect(refused('EXPLAIN ANALYZE DELETE FROM insights.leads')).toBe('not_select');
    expect(refused('CALL do_something()')).toBe('not_select');
    expect(refused('DO $$ BEGIN END $$')).toBe('hidden_text');
    expect(refused('WITH t AS (TABLE pipeline.records) SELECT * FROM t')).toBe('forbidden_word');
  });

  it('refuses other schemas and the system catalogs', () => {
    expect(refused('SELECT * FROM pipeline.records')).toBe('relation_not_allowed');
    expect(refused('SELECT email FROM contacts.contacts')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM identity.users')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM insights.metric_words')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM public.pgmigrations')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM pg_catalog.pg_authid')).toBe('system_catalog');
    expect(refused('SELECT * FROM pg_class')).toBe('system_catalog');
    expect(refused('SELECT * FROM information_schema.tables')).toBe('system_catalog');
    expect(refused("SELECT 'pg_authid'::regclass")).toBe('system_catalog');
    expect(refused('SELECT ctid, * FROM insights.leads')).toBe('forbidden_word');
    expect(refused('SELECT * FROM whinmkt_a.insights.leads')).toBe('relation_not_allowed');
  });

  it('refuses function escapes, hidden text and parameters', () => {
    expect(refused("SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000000', true), count(*) FROM insights.leads")).toBe('forbidden_function');
    expect(refused("SELECT current_setting('app.tenant_id')")).toBe('forbidden_function');
    expect(refused('SELECT pg_sleep(10)')).toBe('system_catalog');
    expect(refused("SELECT dblink('host=x', 'select 1')")).toBe('system_catalog');
    expect(refused("SELECT query_to_xml('select * from pipeline.records', true, true, '')")).toBe('forbidden_function');
    expect(refused('SELECT app.current_tenant_id()')).toBe('relation_not_allowed');
    expect(refused("SELECT lo_import('/etc/passwd')")).toBe('system_catalog');
    expect(refused('SELECT generate_series(1, 100000000)')).toBe('forbidden_function');
    expect(refused('SELECT 1 -- hidden')).toBe('comment');
    expect(refused('SELECT /* x */ 1')).toBe('comment');
    expect(refused('SELECT "Name" FROM insights.campaigns')).toBe('hidden_text');
    expect(refused("SELECT E'\\x41'")).toBe('hidden_text');
    expect(refused("SELECT U&'\\0041'")).toBe('hidden_text');
    expect(refused('SELECT $1')).toBe('parameter');
    expect(refused('SELECT $tag$x$tag$')).toBe('hidden_text');
    expect(refused('SELECT ｓｅｌｅｃｔ')).toBe('hidden_text');
    expect(refused("SELECT 'unclosed")).toBe('unbalanced');
    expect(refused('SELECT (1')).toBe('unbalanced');
    expect(refused('SELECT x::text[]')).toBe(null);
    expect(refused('SELECT x::regrole')).toBe('system_catalog');
    expect(refused('SELECT x::xml')).toBe('forbidden_type');
    expect(refused('')).toBe('empty');
    expect(refused('x'.repeat(5000))).toBe('too_long');
  });

  it('fix round 1: alias.function calls, unknown relations and qualifiers, and CAST types are refused', () => {
    // A name before "." must be insights, a view, a CTE or an alias; after it only a real column.
    expect(refused('select b.row_to_json from brands b')).toBe('column_not_allowed');
    expect(refused('SELECT b.row_to_json FROM insights.brands b')).toBe('column_not_allowed');
    expect(refused('SELECT l.row_to_json FROM insights.leads AS l')).toBe('column_not_allowed');
    expect(refused('SELECT leads.to_jsonb FROM insights.leads')).toBe('column_not_allowed');
    expect(refused('WITH x AS (SELECT 1 AS n FROM insights.leads) SELECT x.row_to_json FROM x')).toBe('column_not_allowed');
    expect(refused('SELECT q.row_to_json FROM (SELECT id FROM insights.leads) q')).toBe('column_not_allowed');
    expect(refused('SELECT (b).row_to_json FROM insights.brands b')).toBe('column_not_allowed');
    expect(refused('SELECT (b.*).name FROM insights.brands b')).toBe('column_not_allowed');
    expect(refused('SELECT z.name FROM insights.brands b')).toBe('relation_not_allowed');
    expect(refused('SELECT jobs.queue.id FROM insights.leads')).toBe('relation_not_allowed');
    // After FROM / JOIN / a FROM-list comma: only insights views, the query's CTEs and sub-queries.
    expect(refused('SELECT * FROM metric_words')).toBe('relation_not_allowed');
    expect(refused('SELECT word FROM metric_words')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM questions')).toBe('relation_not_allowed');
    expect(refused('SELECT count(*) FROM benchmark_runs')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM jobs.queue')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM insights.leads l JOIN metric_words w ON true')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM insights.leads l, metric_words')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM insights.leads l JOIN insights.brands b ON b.id = l.brand_id, metric_words')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM insights.leads l, LATERAL (SELECT * FROM questions) q')).toBe('relation_not_allowed');
    expect(refused('SELECT (SELECT count(*) FROM metric_words) FROM insights.leads')).toBe('relation_not_allowed');
    expect(refused('SELECT * FROM ONLY insights.leads')).toBe('relation_not_allowed');
    // CAST(… AS type) follows the same type rule as "::".
    expect(refused('select cast(name as xml) from insights.campaigns')).toBe('forbidden_type');
    expect(refused('SELECT CAST(id AS regclass) FROM insights.leads')).toBe('forbidden_type');
    expect(refused('SELECT cast(budget AS numeric) FROM insights.campaigns')).toBe(null);
  });

  it('fix round 1: aliases, CTE and sub-query columns, extract and IS DISTINCT FROM still pass', () => {
    for (const sql of [
      'SELECT l.source, l.* FROM insights.leads AS l',
      'SELECT leads.source FROM insights.leads',
      'SELECT x.s, x.campaign_id FROM (SELECT campaign_id, sum(amount) AS s FROM insights.spend GROUP BY campaign_id) AS x',
      'WITH m AS MATERIALIZED (SELECT brand_id, count(*) n FROM insights.leads GROUP BY brand_id) SELECT b.name, m.n FROM m JOIN insights.brands b ON b.id = m.brand_id',
      "SELECT c.name FROM insights.campaigns c WHERE c.status IS DISTINCT FROM 'archived' AND extract(year FROM c.starts_on) = 2026",
      'SELECT l.id FROM insights.leads l LEFT JOIN insights.campaigns c ON c.id = l.campaign_id, insights.brands b WHERE b.id = l.brand_id',
      'SELECT round(l.won_amount * .5, 2) FROM insights.leads l',
    ]) expect(checkSql(sql), sql).toMatchObject({ ok: true });
    // Every column of the allow-list is reachable through an alias.
    for (const view of INSIGHTS_VIEWS) expect(checkSql(`SELECT ${INSIGHTS_VIEW_COLUMNS[view].map((column) => `v.${column}`).join(', ')} FROM insights.${view} v`).ok, view).toBe(true);
  });

  it('every query the semantic layer composes passes (with its own parameters)', () => {
    const scope = { today: '2026-12-11', timeZone: 'Asia/Kolkata', companyCurrency: 'INR', brandIds: [], everyBrand: true };
    for (const metric of METRICS as readonly MetricDef[]) {
      for (const groupBy of [null, 'brand', 'campaign', 'day', 'month'] as const) {
        let plan: Plan;
        try {
          plan = readPlan({ metric: metric.key, groupBy, filters: { brand: 'Lotus' } });
        } catch {
          continue;
        }
        const composed = composeQuery(plan, scope, resolvePeriod(plan.period, scope.today));
        const result = checkSql(composed.sql, { allowParams: true });
        expect(result.ok, `${metric.key} ${groupBy}: ${JSON.stringify(result)}`).toBe(true);
        expect(checkSql(composed.sql).ok).toBe(false);
      }
    }
  });
});
