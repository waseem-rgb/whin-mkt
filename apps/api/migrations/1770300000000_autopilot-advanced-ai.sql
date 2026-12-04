-- Up Migration

-- M17-01 Autopilot mode: the mode (Autopilot / Guided / Expert) as a person's setting with a company
-- default (R-MODE-1; switching never changes or hides data, R-MODE-2), the company's autopilot
-- settings (kill switch, plan day and hour, most proposals a week), the weekly agent plan with its
-- proposals (each one an Inbox request: approve / edit / skip, undo for 24 hours) and the weekly
-- outcome report (WD-218, WD-219).
-- M17-02 Send-time optimisation: a send-time profile per contact and channel (hours of engagement
-- in UTC), the group each optimised email went in (contact / segment / control / default) so the
-- lift can be measured against a control group (WD-220).
-- M17-03 Predictive lead and churn scores: the model per company and kind (trained on the company's
-- won / lost leads and purchases, or the starter model), the scores with their top reasons, the
-- drift check; only for contacts with profiling consent (WD-221, WD-222).
-- Every table is per company (tenant isolation).

CREATE SCHEMA autopilot;
GRANT USAGE ON SCHEMA autopilot TO whinmkt_app;
CREATE SCHEMA predict;
GRANT USAGE ON SCHEMA predict TO whinmkt_app;

-- ------------------------------------------------------------------ settings (one row per company)
CREATE TABLE autopilot.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  default_mode text NOT NULL DEFAULT 'guided' CHECK (default_mode IN ('autopilot', 'guided', 'expert')),
  -- The kill switch: no plan is prepared and no proposal can be approved while it is on.
  paused boolean NOT NULL DEFAULT false,
  paused_by uuid,
  paused_by_name text CHECK (length(paused_by_name) <= 200),
  paused_at timestamptz,
  -- When the weekly plan is prepared (company time zone): 1 = Monday … 7 = Sunday.
  plan_weekday smallint NOT NULL DEFAULT 1 CHECK (plan_weekday BETWEEN 1 AND 7),
  plan_hour smallint NOT NULL DEFAULT 8 CHECK (plan_hour BETWEEN 0 AND 23),
  max_proposals smallint NOT NULL DEFAULT 5 CHECK (max_proposals BETWEEN 1 AND 10),
  -- M17-02: the share of an optimised send that goes at the chosen time (the control group).
  sto_control_percent smallint NOT NULL DEFAULT 10 CHECK (sto_control_percent BETWEEN 0 AND 50),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('autopilot.settings');
GRANT SELECT, INSERT, UPDATE ON autopilot.settings TO whinmkt_app;

-- A person's own mode in one company (no row: the company default).
CREATE TABLE autopilot.user_modes (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL REFERENCES identity.users (id),
  mode text NOT NULL CHECK (mode IN ('autopilot', 'guided', 'expert')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
SELECT app.enable_tenant_isolation('autopilot.user_modes');
GRANT SELECT, INSERT, UPDATE, DELETE ON autopilot.user_modes TO whinmkt_app;

-- ------------------------------------------------------------------ the weekly plan
CREATE TABLE autopilot.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  week_start date NOT NULL,
  week_end date NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  status text NOT NULL CHECK (status IN ('running', 'ready', 'failed', 'skipped')),
  code text CHECK (code ~ '^[a-z_]{1,64}$'),
  -- The agent's summary per language: {"en": "..."}.
  summary jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(summary) = 'object' AND length(summary::text) <= 8000),
  -- The figures the plan was made from (aggregates only, never a contact).
  facts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(facts) = 'object' AND length(facts::text) <= 20000),
  confidence numeric(3, 2) CHECK (confidence BETWEEN 0 AND 1),
  on_behalf_of uuid,
  on_behalf_of_name text NOT NULL DEFAULT '' CHECK (length(on_behalf_of_name) <= 200),
  ai_call_id text CHECK (length(ai_call_id) <= 100),
  -- The outcome report (written the week after): counts and results of what was approved.
  outcome jsonb CHECK (outcome IS NULL OR (jsonb_typeof(outcome) = 'object' AND length(outcome::text) <= 20000)),
  outcome_at timestamptz,
  outcome_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One plan per company and week.
CREATE UNIQUE INDEX plans_week_idx ON autopilot.plans (tenant_id, week_start);
SELECT app.enable_tenant_isolation('autopilot.plans');
GRANT SELECT, INSERT, UPDATE ON autopilot.plans TO whinmkt_app;

CREATE TABLE autopilot.proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  plan_id uuid NOT NULL REFERENCES autopilot.plans (id),
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 10),
  -- What approving makes: a segment, a draft campaign, or nothing (an insight to note).
  kind text NOT NULL CHECK (kind IN ('segment', 'campaign', 'insight')),
  -- The catalogue entry it came from (autopilot-rules.ts), e.g. "churn_winback".
  action text NOT NULL CHECK (action ~ '^[a-z_]{1,40}$'),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  -- The values approving uses (name, channels, dates, message, rules…) and the agent's first values.
  detail jsonb NOT NULL CHECK (jsonb_typeof(detail) = 'object' AND length(detail::text) <= 20000),
  original jsonb NOT NULL CHECK (jsonb_typeof(original) = 'object' AND length(original::text) <= 20000),
  reasons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array' AND length(reasons::text) <= 4000),
  confidence numeric(3, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'skipped', 'undone', 'withdrawn')),
  edited boolean NOT NULL DEFAULT false,
  inbox_request_id uuid,
  -- What approving made: {"type": "segment", "id": "..."}.
  result jsonb,
  decided_by uuid,
  decided_by_name text CHECK (length(decided_by_name) <= 200),
  decided_at timestamptz,
  undo_until timestamptz,
  undone_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, seq)
);
CREATE INDEX proposals_request_idx ON autopilot.proposals (tenant_id, inbox_request_id);
SELECT app.enable_tenant_isolation('autopilot.proposals');
GRANT SELECT, INSERT, UPDATE ON autopilot.proposals TO whinmkt_app;

-- The worker prepares plans for companies where autopilot is in use (company default or a person's mode).
CREATE FUNCTION autopilot.companies_in_use() RETURNS TABLE (tenant_id uuid, time_zone text, weekday smallint, hour smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, autopilot, tenant AS $$
  SELECT c.id, c.time_zone, coalesce(s.plan_weekday, 1::smallint), coalesce(s.plan_hour, 8::smallint)
    FROM tenant.companies c LEFT JOIN autopilot.settings s ON s.tenant_id = c.id
   WHERE NOT coalesce(s.paused, false)
     AND (s.default_mode = 'autopilot' OR EXISTS (SELECT 1 FROM autopilot.user_modes m WHERE m.tenant_id = c.id AND m.mode = 'autopilot'))
$$;
REVOKE ALL ON FUNCTION autopilot.companies_in_use() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION autopilot.companies_in_use() TO whinmkt_app;

-- ------------------------------------------------------------------ M17-02 send-time profiles
CREATE TABLE predict.send_times (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms', 'push')),
  -- Engagements (opens, clicks, reads, replies) in the last 180 days per hour 0–23 of the company's time zone.
  hours integer[] NOT NULL CHECK (cardinality(hours) = 24),
  samples integer NOT NULL CHECK (samples >= 0),
  best_hour smallint CHECK (best_hour BETWEEN 0 AND 23),
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contact_id, channel)
);
SELECT app.enable_tenant_isolation('predict.send_times');
GRANT SELECT, INSERT, UPDATE, DELETE ON predict.send_times TO whinmkt_app;

-- The group each recipient of an optimised email went in (null: not optimised).
ALTER TABLE email.send_messages ADD COLUMN sto_group text CHECK (sto_group IN ('contact', 'segment', 'control', 'default'));

-- ------------------------------------------------------------------ M17-03 models and scores
CREATE TABLE predict.models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('conversion', 'churn')),
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('active', 'retired')),
  -- trained: from the company's own outcomes; starter: fixed weights until there are enough outcomes.
  method text NOT NULL CHECK (method IN ('trained', 'starter')),
  trigger text NOT NULL CHECK (trigger IN ('first', 'schedule', 'manual', 'drift')),
  -- {intercept, weights: {feature: n}, means, stds, bins: {feature: [edges]}, shares: {feature: [p]}}
  params jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object' AND length(params::text) <= 20000),
  -- {examples, positives, negatives, auc, aucOn, baseRate}
  metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object' AND length(metrics::text) <= 4000),
  -- The last drift check: {level, worst, psi: {feature: n}, at}
  drift jsonb CHECK (drift IS NULL OR (jsonb_typeof(drift) = 'object' AND length(drift::text) <= 4000)),
  trained_at timestamptz NOT NULL DEFAULT now(),
  trained_by uuid,
  trained_by_name text NOT NULL DEFAULT '' CHECK (length(trained_by_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, kind, version)
);
CREATE UNIQUE INDEX models_active_idx ON predict.models (tenant_id, kind) WHERE status = 'active';
SELECT app.enable_tenant_isolation('predict.models');
GRANT SELECT, INSERT, UPDATE ON predict.models TO whinmkt_app;

CREATE TABLE predict.scores (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  kind text NOT NULL CHECK (kind IN ('conversion', 'churn')),
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  band text NOT NULL CHECK (band IN ('high', 'medium', 'low')),
  -- The top reasons: [{feature, value, direction: up | down}] (at most 3).
  reasons jsonb NOT NULL CHECK (jsonb_typeof(reasons) = 'array' AND length(reasons::text) <= 2000),
  model_id uuid NOT NULL REFERENCES predict.models (id),
  computed_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, contact_id, kind)
);
CREATE INDEX scores_band_idx ON predict.scores (tenant_id, kind, band);
SELECT app.enable_tenant_isolation('predict.scores');
GRANT SELECT, INSERT, UPDATE, DELETE ON predict.scores TO whinmkt_app;

-- The scoring worker runs for every company (scores need re-working as people act and consent changes).
CREATE FUNCTION predict.companies() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tenant AS $$
  SELECT id FROM tenant.companies
$$;
REVOKE ALL ON FUNCTION predict.companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION predict.companies() TO whinmkt_app;

-- Down Migration
DROP FUNCTION predict.companies();
DROP TABLE predict.scores, predict.models;
ALTER TABLE email.send_messages DROP COLUMN sto_group;
DROP TABLE predict.send_times;
DROP FUNCTION autopilot.companies_in_use();
DROP TABLE autopilot.proposals, autopilot.plans, autopilot.user_modes, autopilot.settings;
DROP SCHEMA predict;
DROP SCHEMA autopilot;
