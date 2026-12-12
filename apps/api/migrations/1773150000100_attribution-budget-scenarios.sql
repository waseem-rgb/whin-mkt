-- M28-08: budget scenarios saved from the mix model's simulator (a weekly budget per channel and
-- what the model expected from it when it was saved).

-- Up Migration
CREATE TABLE attribution.budget_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  run_id uuid NOT NULL REFERENCES attribution.mmm_runs (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('company', 'practice')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- { channelKey: weekly amount }.
  budget jsonb NOT NULL CHECK (jsonb_typeof(budget) = 'object' AND pg_column_size(budget) <= 8000),
  weekly_total numeric(14, 2) NOT NULL CHECK (weekly_total >= 0),
  -- { total: band, perChannel: [...] } as the model expected it when saved.
  expected jsonb NOT NULL CHECK (jsonb_typeof(expected) = 'object' AND pg_column_size(expected) <= 20000),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX budget_scenarios_created_idx ON attribution.budget_scenarios (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('attribution.budget_scenarios');
GRANT SELECT, INSERT, DELETE ON attribution.budget_scenarios TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS attribution.budget_scenarios;
