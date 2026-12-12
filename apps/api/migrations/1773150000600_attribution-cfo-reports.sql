-- M28-07 One-click CFO report (WD-407): the saved copies of the report, frozen as they were built,
-- so the figures a finance head saw can be opened and exported again later. Per company.

-- Up Migration
CREATE TABLE attribution.cfo_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  revenue_source text NOT NULL CHECK (revenue_source IN ('finance', 'mkt')),
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object' AND length(report::text) <= 200000),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cfo_reports_recent_idx ON attribution.cfo_reports (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('attribution.cfo_reports');
GRANT SELECT, INSERT, DELETE ON attribution.cfo_reports TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS attribution.cfo_reports;
