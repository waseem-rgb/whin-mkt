-- Up Migration

-- M21-08: the results of the load-test kit's runs (qa/load), so Platform admin › Background work can
-- show the numbers of the last run. Site-wide (no tenant_id): measured on generated data only.
-- Written by `pnpm load:test` with the owner connection; the API only reads it.
CREATE TABLE platform.speed_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  ran_at timestamptz NOT NULL DEFAULT now(),
  -- "Apple M4 Pro × 14 · 24 GB · darwin": where it ran.
  machine text NOT NULL CHECK (length(machine) <= 300),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  -- [{ measure, result, target, pass }]
  results jsonb NOT NULL CHECK (jsonb_typeof(results) = 'array' AND length(results::text) <= 20000)
);
CREATE INDEX speed_runs_kind_idx ON platform.speed_runs (kind, ran_at DESC);
GRANT SELECT ON platform.speed_runs TO whinmkt_app;

-- Down Migration
DROP TABLE platform.speed_runs;
