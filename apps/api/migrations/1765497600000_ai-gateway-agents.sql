-- Up Migration

-- M02-01, M02-04, M02-05: the AI gateway (metering), the agent runtime (runs and steps) and the
-- company's AI and agent settings. Nothing here holds a provider key: keys live in the environment.
CREATE SCHEMA ai;
GRANT USAGE ON SCHEMA ai TO whinmkt_app;

-- One row per company once an Owner changes something; no row = the defaults.
CREATE TABLE ai.company_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- Emails, phone numbers and known contact names are replaced by placeholders before a call.
  pii_redaction boolean NOT NULL DEFAULT true,
  ai_processing text NOT NULL DEFAULT 'in-region-only' CHECK (ai_processing IN ('in-region-only', 'allow-outside-region')),
  -- USD a month; NULL = the plan default (AI_DEFAULT_MONTHLY_BUDGET).
  monthly_budget numeric(12, 2) CHECK (monthly_budget >= 0),
  -- The month (YYYY-MM) owners were last told the budget was used up (one Inbox notice a month).
  budget_notice_month text CHECK (budget_notice_month ~ '^\d{4}-\d{2}$'),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ai.company_settings');
GRANT SELECT, INSERT, UPDATE ON ai.company_settings TO whinmkt_app;

-- Per agent: on/off, autonomy and daily caps. No row = the agent's defaults (agents.ts).
CREATE TABLE ai.agent_settings (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  agent text NOT NULL CHECK (agent ~ '^[a-z][a-z_]{0,39}$'),
  enabled boolean NOT NULL,
  autonomy text NOT NULL CHECK (autonomy IN ('suggest', 'approve', 'limits')),
  daily_actions integer NOT NULL CHECK (daily_actions BETWEEN 0 AND 10000),
  daily_sends integer NOT NULL CHECK (daily_sends BETWEEN 0 AND 10000000),
  -- In the company's currency.
  daily_spend numeric(14, 2) NOT NULL CHECK (daily_spend >= 0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, agent)
);
SELECT app.enable_tenant_isolation('ai.agent_settings');
GRANT SELECT, INSERT, UPDATE ON ai.agent_settings TO whinmkt_app;

-- Agent runs and their steps (model turns and tool calls). Inputs and outputs are kept with personal
-- data masked.
CREATE TABLE ai.runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  agent text NOT NULL,
  on_behalf_of uuid NOT NULL,
  on_behalf_of_name text NOT NULL,
  dry_run boolean NOT NULL,
  input text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'stopped')),
  outcome_code text,
  answer jsonb,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost numeric(14, 6) NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
SELECT app.enable_tenant_isolation('ai.runs');
CREATE INDEX runs_recent_idx ON ai.runs (tenant_id, started_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai.runs TO whinmkt_app;

CREATE TABLE ai.run_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  run_id uuid NOT NULL REFERENCES ai.runs (id),
  agent text NOT NULL,
  seq integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('model', 'tool')),
  tool text,
  -- read: looks things up; write: changes data, contacts customers or spends (obeys autonomy).
  tool_kind text CHECK (tool_kind IN ('read', 'write')),
  summary text,
  input jsonb,
  -- "Act with approval": the exact input, kept only until the Inbox request is decided (then cleared).
  raw_input jsonb,
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  output jsonb,
  -- model: ok / failed; tool: executed, dry_run, suggested, approval_requested, approved, rejected, refused.
  outcome text NOT NULL,
  outcome_code text,
  sends integer NOT NULL DEFAULT 0,
  spend numeric(14, 2) NOT NULL DEFAULT 0,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost numeric(14, 6) NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  inbox_request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, seq)
);
SELECT app.enable_tenant_isolation('ai.run_steps');
CREATE INDEX run_steps_daily_idx ON ai.run_steps (tenant_id, agent, created_at) WHERE kind = 'tool';
GRANT SELECT, INSERT, UPDATE ON ai.run_steps TO whinmkt_app;

-- Metering: one row per model call (or refused call). Cost in USD from the price table in config.
CREATE TABLE ai.calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  agent text NOT NULL,
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 80),
  provider text NOT NULL,
  model text NOT NULL,
  run_id uuid,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost numeric(14, 6) NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'failed', 'invalid_output', 'refused_region', 'refused_budget')),
  attempts integer NOT NULL DEFAULT 0,
  -- What kinds of personal data were replaced (counts only), e.g. {"email": 2, "phone": 1}.
  redacted jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ai.calls');
CREATE INDEX calls_month_idx ON ai.calls (tenant_id, created_at);
GRANT SELECT, INSERT ON ai.calls TO whinmkt_app;
