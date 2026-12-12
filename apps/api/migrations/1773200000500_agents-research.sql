-- M29-03 Research agent (WD-426): research briefs from PRACTICE sources only (deterministic sample
-- data, labelled), saved per company.

-- Up Migration
CREATE TABLE agents.research_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  topic text NOT NULL CHECK (length(topic) BETWEEN 2 AND 80),
  country text NOT NULL CHECK (country IN ('IN', 'AE')),
  -- Always practice data until real sources are approved.
  practice boolean NOT NULL DEFAULT true CHECK (practice),
  brief jsonb NOT NULL CHECK (jsonb_typeof(brief) = 'object'),
  learnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(learnings) = 'array'),
  run_id uuid,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('agents.research_briefs');
CREATE INDEX research_briefs_tenant_idx ON agents.research_briefs (tenant_id, created_at DESC);
GRANT SELECT, INSERT, DELETE ON agents.research_briefs TO whinmkt_app;

-- Down Migration
DROP TABLE agents.research_briefs;
