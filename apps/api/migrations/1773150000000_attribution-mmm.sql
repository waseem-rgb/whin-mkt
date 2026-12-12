-- M28-02 Marketing mix modelling (WD-401): Attribution 2's own schema and the mix model runs.
--  - attribution.mmm_runs: each run of the weekly mix model (on the company's data or the practice
--    data), queued by a person or the weekly loop and done by the `attribution.mmm` job on the M19
--    queue: its status, what was missing when the data was too thin, and the result (estimates with
--    their 90% intervals and a few posterior samples for the budget simulator).
-- Every table is per company (tenant isolation).

-- Up Migration
CREATE SCHEMA attribution;
GRANT USAGE ON SCHEMA attribution TO whinmkt_app;

CREATE TABLE attribution.mmm_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  source text NOT NULL CHECK (source IN ('company', 'practice')),
  trigger text NOT NULL CHECK (trigger IN ('manual', 'weekly')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'not_enough_data')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  weeks integer CHECK (weeks >= 0),
  requested_by uuid,
  requested_by_name text CHECK (length(requested_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  -- [{ what, have, need }] when the data was too thin.
  missing jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(missing) = 'array'),
  result jsonb CHECK (result IS NULL OR (jsonb_typeof(result) = 'object' AND length(result::text) <= 400000)),
  error text CHECK (error ~ '^[a-z_]{1,64}$')
);
CREATE INDEX mmm_runs_recent_idx ON attribution.mmm_runs (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('attribution.mmm_runs');
GRANT SELECT, INSERT, UPDATE ON attribution.mmm_runs TO whinmkt_app;

-- The companies with spend (for the weekly loop), before any company is known.
CREATE FUNCTION attribution.companies_with_spend() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, attribution AS $$
  SELECT tenant_id FROM spend.entries WHERE NOT removed AND status = 'actual'
  UNION
  SELECT tenant_id FROM ads.campaign_days WHERE spend > 0
$$;
REVOKE ALL ON FUNCTION attribution.companies_with_spend() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION attribution.companies_with_spend() TO whinmkt_app;

-- Down Migration
DROP SCHEMA attribution CASCADE;
