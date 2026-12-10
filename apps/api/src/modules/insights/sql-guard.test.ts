// M25-03: the SQL checker. Read-only questions over the insights views pass; every write, DDL,
// multi-statement, comment, catalog, other-schema, function escape and hidden-text trick is refused.
import { describe, expect, it } from 'vitest';
import { composeQuery, METRICS, type MetricDef, type Plan, readPlan, resolvePeriod } from './semantic-layer.js';
import { checkSql } from './sql-guard.js';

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
