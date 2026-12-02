-- Up Migration

-- M04-05: A/B tests. A test belongs to a campaign and, optionally, one of its messaging activities
-- (email, WhatsApp, SMS, push). It tests ONE thing (subject, content, send time or offer) with 2–4
-- variants A–D: a test group (a % of the audience) is split between the variants (the shares total
-- exactly 100 %), and after the wait the winner by the chosen metric goes to the rest. Nothing is
-- sent before M06/M07: the test group's send and the "send the winner to the rest" are RECORDED
-- steps, and the results are mock (seeded generator or typed in by hand). Percentages are exact
-- decimals (one decimal), never floats. Tests are never deleted (cancelled instead): no DELETE.
CREATE TABLE campaigns.ab_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  campaign_id uuid NOT NULL REFERENCES campaigns.campaigns (id),
  activity_id uuid REFERENCES campaigns.activities (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  variable text NOT NULL CHECK (variable IN ('subject', 'content', 'send_time', 'offer')),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms', 'push')),
  metric text NOT NULL CHECK (metric IN ('open', 'click', 'order')),
  -- WhatsApp and SMS have no "opened" signal.
  CHECK (NOT (metric = 'open' AND channel IN ('whatsapp', 'sms'))),
  test_percent numeric(4, 1) NOT NULL CHECK (test_percent >= 1 AND test_percent <= 90),
  wait_hours integer NOT NULL CHECK (wait_hours BETWEEN 1 AND 168),
  fallback text NOT NULL DEFAULT 'ask_person' CHECK (fallback IN ('ask_person', 'pick_best', 'keep_a')),
  -- [{ label, share, subject, content, offer, sendAt }] (sendAt: wall-clock, company time zone).
  variants jsonb NOT NULL CHECK (jsonb_typeof(variants) = 'array' AND jsonb_array_length(variants) BETWEEN 2 AND 4),
  -- The first and last moment the test group goes out, and when the winner is picked (last + wait).
  starts_at timestamptz NOT NULL,
  last_send_at timestamptz NOT NULL,
  decide_at timestamptz NOT NULL,
  CHECK (last_send_at >= starts_at AND decide_at > last_send_at),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'needs_decision', 'completed', 'cancelled')),
  -- The reachable audience when it was scheduled (the group sizes come from it).
  audience integer CHECK (audience >= 0),
  -- [{ label, sent, opens, clicks, orders }] and where they come from.
  results jsonb,
  results_source text CHECK (results_source IN ('mock', 'hand')),
  results_at timestamptz,
  winner text CHECK (winner IN ('A', 'B', 'C', 'D')),
  -- 'significant' (the maths), 'person' (picked by hand), 'fallback_best', 'fallback_keep_a'.
  winner_reason text CHECK (winner_reason IN ('significant', 'person', 'fallback_best', 'fallback_keep_a')),
  winner_p numeric(8, 6),
  decided_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  -- The RECORDED (mock) step: the winner to the rest of the audience, at this moment.
  rest_send_at timestamptz,
  rest_count integer CHECK (rest_count >= 0),
  inbox_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('campaigns.ab_tests');
CREATE INDEX ab_tests_campaign_idx ON campaigns.ab_tests (campaign_id, created_at);
CREATE INDEX ab_tests_due_idx ON campaigns.ab_tests (tenant_id, status, starts_at, decide_at) WHERE status IN ('scheduled', 'running');
GRANT SELECT, INSERT, UPDATE ON campaigns.ab_tests TO whinmkt_app;

-- The tests' definitions as text, kept on the campaign: a material field like the message.
ALTER TABLE campaigns.campaigns ADD COLUMN ab_digest text;

-- The scheduler (every minute): companies with tests that may start or be decided.
CREATE FUNCTION campaigns.companies_with_ab_due(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, campaigns AS $$
  SELECT DISTINCT tenant_id FROM campaigns.ab_tests
   WHERE (status = 'scheduled' AND starts_at <= at) OR (status = 'running' AND decide_at <= at)
$$;
REVOKE ALL ON FUNCTION campaigns.companies_with_ab_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION campaigns.companies_with_ab_due(timestamptz) TO whinmkt_app;

-- Down Migration

DROP FUNCTION campaigns.companies_with_ab_due(timestamptz);
ALTER TABLE campaigns.campaigns DROP COLUMN ab_digest;
DROP TABLE campaigns.ab_tests;
