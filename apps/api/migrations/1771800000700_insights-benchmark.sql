-- Up Migration
-- M25-08: the Ask your data benchmark's runs (the same questions for every company; not company
-- data). The Metrics page shows the latest score and its date.
CREATE TABLE insights.benchmark_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('fake', 'live')),
  provider text NOT NULL,
  model text NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  right_answers integer NOT NULL CHECK (right_answers >= 0),
  score numeric NOT NULL CHECK (score BETWEEN 0 AND 1),
  unsafe_total integer NOT NULL,
  unsafe_refused integer NOT NULL,
  by_language jsonb NOT NULL,
  passed boolean NOT NULL,
  run_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON insights.benchmark_runs TO whinmkt_app;

-- Down Migration
DROP TABLE insights.benchmark_runs;
