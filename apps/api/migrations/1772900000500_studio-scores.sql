-- Up Migration

-- M23-09 predicted performance score: per company and channel, every fit of the ridge regression
-- (versioned; refits daily through the job queue and on Retrain), with its honest holdout check
-- against the naive guess, or the reason it refused (too few sends). Only message text features
-- and send totals are used: nothing personal.

CREATE TABLE studio.score_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms')),
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('ready', 'refused')),
  -- Refused: too_few_sends or too_few_holdout, with how many there are and how many are needed.
  reason text CHECK (reason IN ('too_few_sends', 'too_few_holdout')),
  have integer,
  need integer,
  sends integer NOT NULL DEFAULT 0,
  holdout integer NOT NULL DEFAULT 0,
  mae_model numeric(10, 6),
  mae_naive numeric(10, 6),
  beats_naive boolean,
  -- {means, stds, beta, intercept, sigma, n} and the past click rates (for the percentile).
  model jsonb CHECK (model IS NULL OR (jsonb_typeof(model) = 'object' AND length(model::text) <= 20000)),
  rates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(rates) = 'array' AND length(rates::text) <= 60000),
  trained_by text NOT NULL CHECK (trained_by IN ('job', 'person')),
  trained_by_name text,
  trained_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, version)
);
CREATE INDEX score_models_latest_idx ON studio.score_models (tenant_id, channel, version DESC);
SELECT app.enable_tenant_isolation('studio.score_models');
GRANT SELECT, INSERT ON studio.score_models TO whinmkt_app;

-- Down Migration
DROP TABLE studio.score_models;
