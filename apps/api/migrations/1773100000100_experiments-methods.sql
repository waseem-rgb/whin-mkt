-- M27-03 Sequential and Bayesian statistics, guardrails (WD-382, WD-383). Each A/B test chooses its
-- method: fixed (judged only at the planned end), sequential (an always-valid p-value; its running
-- minimum over the looks is kept in seq_p) or bayesian. A fixed test may carry the people per variant
-- its plan needs (from the sample-size calculator): a guardrail before any automatic winner.

-- Up Migration
ALTER TABLE campaigns.ab_tests ADD COLUMN method text NOT NULL DEFAULT 'fixed' CHECK (method IN ('fixed', 'sequential', 'bayesian'));
ALTER TABLE campaigns.ab_tests ADD COLUMN planned_per_variant integer CHECK (planned_per_variant BETWEEN 1 AND 10000000);
ALTER TABLE campaigns.ab_tests ADD COLUMN seq_p numeric(12, 10) CHECK (seq_p BETWEEN 0 AND 1);
-- The guardrail that stopped an automatic winner, if any (shown on the test and in the Inbox).
ALTER TABLE campaigns.ab_tests ADD COLUMN guardrail text CHECK (guardrail IN ('enough_people', 'enough_plan', 'sample_ratio', 'unsubscribes'));
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_winner_reason_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_winner_reason_check CHECK (winner_reason IN ('significant', 'person', 'fallback_best', 'fallback_keep_a', 'early'));

-- The scheduler also looks every minute at running sequential and Bayesian tests (they may stop early).
CREATE OR REPLACE FUNCTION campaigns.companies_with_ab_due(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, campaigns AS $$
  SELECT DISTINCT tenant_id FROM campaigns.ab_tests
   WHERE (status = 'scheduled' AND starts_at <= at) OR (status = 'running' AND (decide_at <= at OR method <> 'fixed'))
$$;

-- Down Migration
CREATE OR REPLACE FUNCTION campaigns.companies_with_ab_due(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, campaigns AS $$
  SELECT DISTINCT tenant_id FROM campaigns.ab_tests
   WHERE (status = 'scheduled' AND starts_at <= at) OR (status = 'running' AND decide_at <= at)
$$;
ALTER TABLE campaigns.ab_tests DROP CONSTRAINT ab_tests_winner_reason_check;
ALTER TABLE campaigns.ab_tests ADD CONSTRAINT ab_tests_winner_reason_check CHECK (winner_reason IN ('significant', 'person', 'fallback_best', 'fallback_keep_a'));
ALTER TABLE campaigns.ab_tests DROP COLUMN guardrail;
ALTER TABLE campaigns.ab_tests DROP COLUMN seq_p;
ALTER TABLE campaigns.ab_tests DROP COLUMN planned_per_variant;
ALTER TABLE campaigns.ab_tests DROP COLUMN method;
