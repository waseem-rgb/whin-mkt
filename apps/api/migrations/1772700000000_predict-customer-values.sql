-- Up Migration

-- M24-01 Customer lifetime value (WD-270, WD-271): the value models per company (BG/NBD + Gamma-Gamma
-- now; the next stories add their kinds to the same table), each a version that is either fitted
-- (with its holdout figures) or refused (with what was missing), and the values per person, only
-- for people with profiling consent. Every table is per company (tenant isolation).

CREATE TABLE predict.value_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('clv', 'next_purchase', 'affinity', 'discount', 'best_channel')),
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('active', 'retired')),
  -- fitted: made from the company's own data and checked on a holdout; refused: too little data.
  outcome text NOT NULL CHECK (outcome IN ('fitted', 'refused')),
  trigger text NOT NULL CHECK (trigger IN ('first', 'schedule', 'manual')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  params jsonb CHECK (params IS NULL OR (jsonb_typeof(params) = 'object' AND length(params::text) <= 200000)),
  -- What the model was made from and its holdout figures (never invented: computed at fitting).
  metrics jsonb CHECK (metrics IS NULL OR (jsonb_typeof(metrics) = 'object' AND length(metrics::text) <= 20000)),
  -- A refusal: {code, have, need} and the counts it saw.
  refusal jsonb CHECK (refusal IS NULL OR (jsonb_typeof(refusal) = 'object' AND length(refusal::text) <= 4000)),
  CHECK ((outcome = 'fitted') = (params IS NOT NULL AND metrics IS NOT NULL) AND (outcome = 'refused') = (refusal IS NOT NULL)),
  trained_at timestamptz NOT NULL DEFAULT now(),
  -- The last daily run that used (or re-checked) this version.
  checked_at timestamptz NOT NULL DEFAULT now(),
  trained_by uuid,
  trained_by_name text NOT NULL DEFAULT '' CHECK (length(trained_by_name) <= 200),
  UNIQUE (tenant_id, kind, version)
);
CREATE UNIQUE INDEX value_models_active_idx ON predict.value_models (tenant_id, kind) WHERE status = 'active';
SELECT app.enable_tenant_isolation('predict.value_models');
GRANT SELECT, INSERT, UPDATE ON predict.value_models TO whinmkt_app;

-- One row per predicted person; each measure's columns are empty when its model refused or the
-- person is not in its population. The daily run replaces the rows of the company.
CREATE TABLE predict.customer_values (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  p_alive numeric(5, 4) CHECK (p_alive BETWEEN 0 AND 1),
  purchases_12m numeric(10, 3) CHECK (purchases_12m >= 0),
  value_per_purchase numeric(18, 2) CHECK (value_per_purchase >= 0),
  spend_12m numeric(18, 2) CHECK (spend_12m >= 0),
  clv_band text CHECK (clv_band IN ('top', 'middle', 'low')),
  -- The model's inputs for this person: {x, recencyWeeks, ageWeeks, avgValue}.
  clv_inputs jsonb CHECK (clv_inputs IS NULL OR (jsonb_typeof(clv_inputs) = 'object' AND length(clv_inputs::text) <= 1000)),
  clv_model_id uuid REFERENCES predict.value_models (id),
  CHECK ((spend_12m IS NULL) = (clv_model_id IS NULL)),
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contact_id)
);
CREATE INDEX customer_values_spend_idx ON predict.customer_values (tenant_id, spend_12m DESC NULLS LAST);
SELECT app.enable_tenant_isolation('predict.customer_values');
GRANT SELECT, INSERT, UPDATE, DELETE ON predict.customer_values TO whinmkt_app;

-- Down Migration
DROP TABLE predict.customer_values;
DROP TABLE predict.value_models;
