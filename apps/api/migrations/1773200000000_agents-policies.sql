-- M29-07 Policy engine (WD-420): Agents 2's own schema, the company's policy per action type and
-- the company's kill switch for every agent action. No row = the defaults in action-policy.ts.
-- The policy answer of every tool call is kept on its step (ai.run_steps.policy).

-- Up Migration
CREATE SCHEMA agents;
GRANT USAGE ON SCHEMA agents TO whinmkt_app;

CREATE TABLE agents.policies (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  action_type text NOT NULL CHECK (action_type IN ('read', 'draft', 'segment', 'memory', 'content_change', 'schedule', 'send', 'spend', 'budget_change', 'pause', 'data_change', 'delete')),
  decision text NOT NULL CHECK (decision IN ('auto', 'ask', 'never')),
  -- In the company's currency: at or under it "auto" acts on its own, above it asks.
  auto_spend_max numeric(14, 2) CHECK (auto_spend_max IS NULL OR auto_spend_max >= 0),
  updated_by uuid,
  updated_by_name text CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, action_type),
  CHECK (action_type <> 'read' OR decision <> 'ask')
);
SELECT app.enable_tenant_isolation('agents.policies');
GRANT SELECT, INSERT, UPDATE, DELETE ON agents.policies TO whinmkt_app;

-- One row per company (none = agents may act).
CREATE TABLE agents.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  stopped boolean NOT NULL DEFAULT false,
  stopped_by uuid,
  stopped_by_name text CHECK (length(stopped_by_name) <= 200),
  stopped_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('agents.settings');
GRANT SELECT, INSERT, UPDATE ON agents.settings TO whinmkt_app;

-- { decision, reasons, actionType } as the engine answered.
ALTER TABLE ai.run_steps ADD COLUMN policy jsonb CHECK (policy IS NULL OR jsonb_typeof(policy) = 'object');

-- Companies whose Ads agent already acts on its own (M13-04: "Act within limits" with pacing on
-- "Act") keep doing so: their budget changes stay automatic.
INSERT INTO agents.policies (tenant_id, action_type, decision)
SELECT s.tenant_id, 'budget_change', 'auto'
  FROM ai.agent_settings s JOIN ads.pacing_settings p ON p.tenant_id = s.tenant_id
 WHERE s.agent = 'ads' AND s.enabled AND s.autonomy = 'limits' AND p.mode = 'act';

-- Down Migration
ALTER TABLE ai.run_steps DROP COLUMN IF EXISTS policy;
DROP TABLE IF EXISTS agents.settings;
DROP TABLE IF EXISTS agents.policies;
DROP SCHEMA IF EXISTS agents;
