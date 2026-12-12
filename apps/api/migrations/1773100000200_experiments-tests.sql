-- M27-02 Multivariate, journey, page and offer tests (WD-384, WD-385).
--  - campaigns.ab_tests: a 'multivariate' variable (2–3 subjects × 2–3 contents, every combination
--    a cell, up to 9 cells A–I);
--  - experiments.tests: journey, page and offer tests (2–4 arms of one brand), Draft → Running →
--    Completed (a person names the winner) or Stopped, the winner applied by a person;
--  - experiments.exposures: who entered which arm (journeys, offers): one row per person and test;
--  - experiments.arm_stats: landing-page visitors and form answers per arm and day (no visitor data).

-- Up Migration
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_variable_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_variable_check CHECK (variable IN ('subject', 'content', 'send_time', 'offer', 'multivariate'));

CREATE TABLE experiments.tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('journey', 'page', 'offer')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- [{ "label": "A", "ref": "<journey, page or offer id>" }, …] (2–4).
  arms jsonb NOT NULL CHECK (jsonb_typeof(arms) = 'array' AND jsonb_array_length(arms) BETWEEN 2 AND 4),
  -- The share of each arm (even; M27-04 bandits change them).
  shares jsonb NOT NULL CHECK (jsonb_typeof(shares) = 'array'),
  method text NOT NULL DEFAULT 'fixed' CHECK (method IN ('fixed', 'sequential', 'bayesian')),
  outcome_days integer NOT NULL DEFAULT 7 CHECK (outcome_days BETWEEN 1 AND 60),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'completed', 'stopped')),
  started_at timestamptz,
  ended_at timestamptz,
  winner text CHECK (winner ~ '^[A-D]$'),
  winner_by_name text CHECK (length(winner_by_name) <= 200),
  applied_at timestamptz,
  applied_by_name text CHECK (length(applied_by_name) <= 200),
  seq_p numeric(12, 10) CHECK (seq_p BETWEEN 0 AND 1),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'completed' OR winner IS NOT NULL),
  CHECK (applied_at IS NULL OR status = 'completed')
);
SELECT app.enable_tenant_isolation('experiments.tests');
CREATE INDEX tests_live_idx ON experiments.tests (tenant_id, kind, status);
GRANT SELECT, INSERT, UPDATE ON experiments.tests TO whinmkt_app;

CREATE TABLE experiments.exposures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  test_id uuid NOT NULL REFERENCES experiments.tests (id),
  arm smallint NOT NULL CHECK (arm BETWEEN 0 AND 3),
  -- Emptied when the person is erased (they stay counted).
  contact_id uuid REFERENCES contacts.contacts (id),
  exposed_at timestamptz NOT NULL,
  UNIQUE (tenant_id, test_id, contact_id)
);
SELECT app.enable_tenant_isolation('experiments.exposures');
CREATE INDEX exposures_test_idx ON experiments.exposures (tenant_id, test_id, arm);
CREATE INDEX exposures_contact_idx ON experiments.exposures (tenant_id, contact_id);
GRANT SELECT, INSERT, UPDATE ON experiments.exposures TO whinmkt_app;

CREATE TABLE experiments.arm_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  test_id uuid NOT NULL REFERENCES experiments.tests (id),
  arm smallint NOT NULL CHECK (arm BETWEEN 0 AND 3),
  day date NOT NULL,
  exposures integer NOT NULL DEFAULT 0 CHECK (exposures >= 0),
  conversions integer NOT NULL DEFAULT 0 CHECK (conversions >= 0),
  PRIMARY KEY (test_id, arm, day)
);
SELECT app.enable_tenant_isolation('experiments.arm_stats');
GRANT SELECT, INSERT, UPDATE ON experiments.arm_stats TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS experiments.arm_stats;
DROP TABLE IF EXISTS experiments.exposures;
DROP TABLE IF EXISTS experiments.tests;
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_variable_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_variable_check CHECK (variable IN ('subject', 'content', 'send_time', 'offer'));
