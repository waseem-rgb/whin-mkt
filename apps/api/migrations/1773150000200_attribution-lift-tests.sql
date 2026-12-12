-- M28-03 Incrementality: geo and audience holdouts (WD-403).
--  - attribution.lift_tests: a brand's lift test (audience: a list or segment split into treatment
--    and holdout by a stable hash, written to two static lists; geo: test and control cities and a
--    pre-period), Draft → Running → Ended.
--  - attribution.lift_members: who was in which group of an audience test, fixed at its start.

-- Up Migration
CREATE TABLE attribution.lift_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind IN ('audience', 'geo')),
  metric text NOT NULL DEFAULT 'purchases' CHECK (metric IN ('purchases', 'leads')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'ended')),
  holdout_pct integer NOT NULL DEFAULT 10 CHECK (holdout_pct BETWEEN 5 AND 50),
  source_id uuid REFERENCES segments.segments (id),
  treatment_list_id uuid REFERENCES segments.segments (id),
  holdout_list_id uuid REFERENCES segments.segments (id),
  test_cities text[] NOT NULL DEFAULT '{}' CHECK (cardinality(test_cities) <= 50),
  control_cities text[] NOT NULL DEFAULT '{}' CHECK (cardinality(control_cities) <= 50),
  pre_days integer NOT NULL DEFAULT 28 CHECK (pre_days BETWEEN 14 AND 90),
  started_at timestamptz,
  ended_at timestamptz,
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'audience' OR source_id IS NOT NULL),
  CHECK (status = 'draft' OR started_at IS NOT NULL),
  CHECK (status <> 'ended' OR ended_at IS NOT NULL)
);
CREATE INDEX lift_tests_recent_idx ON attribution.lift_tests (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('attribution.lift_tests');
GRANT SELECT, INSERT, UPDATE, DELETE ON attribution.lift_tests TO whinmkt_app;

CREATE TABLE attribution.lift_members (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  test_id uuid NOT NULL REFERENCES attribution.lift_tests (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  arm text NOT NULL CHECK (arm IN ('treatment', 'holdout')),
  PRIMARY KEY (test_id, contact_id)
);
CREATE INDEX lift_members_contact_idx ON attribution.lift_members (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('attribution.lift_members');
GRANT SELECT, INSERT, DELETE ON attribution.lift_members TO whinmkt_app;

-- Down Migration
DROP TABLE attribution.lift_members;
DROP TABLE attribution.lift_tests;
