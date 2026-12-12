-- M27-01 Real A/B sends with auto-winner (WD-380, WD-381). An A/B test now has a delivery:
--  - 'real': every message really goes, one per person, through the existing send path (the
--    Compliance guard and the Send Governor decide per person; practice providers on localhost);
--    the results are measured from these messages (sent, opened, clicked, ordered, unsubscribed);
--  - 'practice': the old M04-05 behaviour (nothing sent, simulated or typed-in results), kept for
--    the tests that existed before and clearly labelled.
-- experiments.ab_messages holds one row per person of a real test: their group (a variant of the
-- test group, or the rest who get the winner), when it is due and what happened to it.

-- Up Migration
CREATE SCHEMA experiments;
GRANT USAGE ON SCHEMA experiments TO whinmkt_app;

ALTER TABLE campaigns.ab_tests ADD COLUMN delivery text NOT NULL DEFAULT 'practice' CHECK (delivery IN ('real', 'practice'));
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_results_source_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_results_source_check CHECK (results_source IN ('mock', 'hand', 'measured'));

CREATE TABLE experiments.ab_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  test_id uuid NOT NULL REFERENCES campaigns.ab_tests (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  -- The variant the person gets (the winner's for the rest).
  variant text NOT NULL CHECK (variant ~ '^[A-I]$'),
  -- test: a variant of the test group; rest: the winner after the decision.
  phase text NOT NULL CHECK (phase IN ('test', 'rest')),
  -- M27-04: the wave of a bandit test (1 for every other test).
  wave smallint NOT NULL DEFAULT 1 CHECK (wave BETWEEN 1 AND 4),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'failed', 'cancelled')),
  reason text CHECK (length(reason) <= 300),
  due_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  compliance jsonb,
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, test_id, contact_id)
);
SELECT app.enable_tenant_isolation('experiments.ab_messages');
CREATE INDEX ab_messages_due_idx ON experiments.ab_messages (tenant_id, due_at) WHERE status = 'queued';
CREATE INDEX ab_messages_test_idx ON experiments.ab_messages (tenant_id, test_id, phase, variant);
CREATE INDEX ab_messages_contact_idx ON experiments.ab_messages (tenant_id, contact_id);
GRANT SELECT, INSERT, UPDATE ON experiments.ab_messages TO whinmkt_app;

-- The sender (every few seconds): companies with real A/B messages due.
CREATE FUNCTION experiments.companies_with_due_ab(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, experiments AS $$
  SELECT DISTINCT tenant_id FROM experiments.ab_messages WHERE (status = 'queued' AND due_at <= at) OR (status = 'sending' AND claimed_at < at - interval '10 minutes')
$$;
REVOKE ALL ON FUNCTION experiments.companies_with_due_ab(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION experiments.companies_with_due_ab(timestamptz) TO whinmkt_app;

-- Down Migration
DROP FUNCTION IF EXISTS experiments.companies_with_due_ab(timestamptz);
DROP TABLE IF EXISTS experiments.ab_messages;
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_results_source_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_results_source_check CHECK (results_source IN ('mock', 'hand'));
ALTER TABLE campaigns.ab_tests DROP COLUMN delivery;
DROP SCHEMA IF EXISTS experiments;
