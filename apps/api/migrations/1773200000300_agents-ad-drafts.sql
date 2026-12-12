-- M29-01 Campaign agent (WD-424): practice ad drafts the agent proposes for a brief. Practice only:
-- nothing goes to an ad platform and nothing is spent; a person reviews them.

-- Up Migration
CREATE TABLE agents.ad_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  platform text NOT NULL CHECK (platform IN ('meta', 'google')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  headline text NOT NULL CHECK (length(headline) BETWEEN 1 AND 40),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  daily_budget numeric(14, 2) CHECK (daily_budget IS NULL OR daily_budget >= 0),
  starts_on date,
  ends_on date,
  practice boolean NOT NULL DEFAULT true CHECK (practice),
  agent text CHECK (length(agent) <= 40),
  run_id uuid,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('agents.ad_drafts');
CREATE INDEX ad_drafts_tenant_idx ON agents.ad_drafts (tenant_id, created_at DESC);
GRANT SELECT, INSERT, DELETE ON agents.ad_drafts TO whinmkt_app;

-- Down Migration
DROP TABLE agents.ad_drafts;
