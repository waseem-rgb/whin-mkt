-- M27-04 Bandit mode (WD-386). A real A/B test may run as a bandit: its test group goes in 4 waves
-- across the wait (later waves wait as 'planned' messages until their wave's shares are known); page
-- and offer tests may recompute their shares every hour. Every wave, recompute and final choice is
-- kept in experiments.bandit_steps (and audited).

-- Up Migration
ALTER TABLE campaigns.ab_tests ADD COLUMN bandit boolean NOT NULL DEFAULT false;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_bandit_real CHECK (NOT bandit OR delivery = 'real');
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_winner_reason_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_winner_reason_check CHECK (winner_reason IN ('significant', 'person', 'fallback_best', 'fallback_keep_a', 'early', 'bandit'));

ALTER TABLE experiments.ab_messages DROP CONSTRAINT ab_messages_status_check;
ALTER TABLE experiments.ab_messages ADD CONSTRAINT ab_messages_status_check CHECK (status IN ('planned', 'queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled'));
CREATE INDEX ab_messages_planned_idx ON experiments.ab_messages (tenant_id, due_at) WHERE status = 'planned';

ALTER TABLE experiments.tests ADD COLUMN bandit boolean NOT NULL DEFAULT false;
ALTER TABLE experiments.tests ADD COLUMN shares_at timestamptz;

CREATE TABLE experiments.bandit_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- 'ab': campaigns.ab_tests; 'test': experiments.tests.
  test_kind text NOT NULL CHECK (test_kind IN ('ab', 'test')),
  test_id uuid NOT NULL,
  -- A/B: the wave (1–4) or 5 for the final choice; page and offer tests: 1, 2, 3… per recompute.
  step integer NOT NULL CHECK (step >= 1),
  kind text NOT NULL CHECK (kind IN ('wave', 'recompute', 'final')),
  -- The share per arm (A, B, …) and the figures it came from (people and successes per arm).
  shares jsonb NOT NULL,
  figures jsonb NOT NULL,
  people integer CHECK (people >= 0),
  at timestamptz NOT NULL,
  UNIQUE (tenant_id, test_kind, test_id, step)
);
SELECT app.enable_tenant_isolation('experiments.bandit_steps');
GRANT SELECT, INSERT ON experiments.bandit_steps TO whinmkt_app;

-- The sender also wakes for bandit waves that are due.
CREATE OR REPLACE FUNCTION experiments.companies_with_due_ab(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, experiments AS $$
  SELECT DISTINCT tenant_id FROM experiments.ab_messages WHERE (status IN ('queued', 'planned') AND due_at <= at) OR (status = 'sending' AND claimed_at < at - interval '10 minutes')
$$;

-- The hourly recompute of page and offer bandits.
CREATE FUNCTION experiments.companies_with_bandits() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, experiments AS $$
  SELECT DISTINCT tenant_id FROM experiments.tests WHERE status = 'running' AND bandit
$$;
REVOKE ALL ON FUNCTION experiments.companies_with_bandits() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION experiments.companies_with_bandits() TO whinmkt_app;

-- Down Migration
DROP FUNCTION IF EXISTS experiments.companies_with_bandits();
CREATE OR REPLACE FUNCTION experiments.companies_with_due_ab(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, experiments AS $$
  SELECT DISTINCT tenant_id FROM experiments.ab_messages WHERE (status = 'queued' AND due_at <= at) OR (status = 'sending' AND claimed_at < at - interval '10 minutes')
$$;
DROP TABLE IF EXISTS experiments.bandit_steps;
ALTER TABLE experiments.tests DROP COLUMN shares_at;
ALTER TABLE experiments.tests DROP COLUMN bandit;
DROP INDEX IF EXISTS experiments.ab_messages_planned_idx;
ALTER TABLE experiments.ab_messages DROP CONSTRAINT ab_messages_status_check;
ALTER TABLE experiments.ab_messages ADD CONSTRAINT ab_messages_status_check CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled'));
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_winner_reason_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_winner_reason_check CHECK (winner_reason IN ('significant', 'person', 'fallback_best', 'fallback_keep_a', 'early'));
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_bandit_real;
ALTER TABLE campaigns.ab_tests DROP COLUMN bandit;
