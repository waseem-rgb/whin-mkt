-- Up Migration

-- M03-01, M03-02: the marketing plan, its goals and its budget split. A plan's goals and budget
-- lines belong to a VERSION: version 1 is the first draft; once approved the plan is locked and a
-- change is a new draft version (a change request) that needs approval too. Approving it makes it
-- the plan's current version; the old one stays (superseded), so history shows both. Nothing is
-- deleted: whinmkt_app has no DELETE here.
CREATE SCHEMA planning;
GRANT USAGE ON SCHEMA planning TO whinmkt_app;

CREATE TABLE planning.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- Optional: a brand's plan. Null = the whole company.
  brand_id uuid REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  period_type text NOT NULL CHECK (period_type IN ('year', 'quarter', 'custom')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  CHECK (ends_on >= starts_on AND ends_on <= starts_on + 731),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'closed', 'archived')),
  -- Always the company's currency (amounts are never converted).
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  owner_id uuid NOT NULL,
  owner_name text NOT NULL DEFAULT '',
  -- The version in force (the approved one, or the first draft before any approval).
  current_version_id uuid,
  -- A change request on an approved plan (a draft or awaiting version), else null.
  pending_version_id uuid,
  approved_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('planning.plans');
CREATE INDEX plans_tenant_idx ON planning.plans (tenant_id, starts_on DESC);
GRANT SELECT, INSERT, UPDATE ON planning.plans TO whinmkt_app;

CREATE TABLE planning.plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  plan_id uuid NOT NULL REFERENCES planning.plans (id),
  number integer NOT NULL CHECK (number >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'superseded', 'rejected', 'withdrawn')),
  -- The plan's total budget: the lines must add up to exactly this (checked on submit and approval).
  total_amount numeric(18, 4) NOT NULL CHECK (total_amount >= 0),
  -- E.g. "excl. GST", "excl. VAT": WHIN-MKT never calculates tax itself.
  tax_note text NOT NULL DEFAULT '' CHECK (length(tax_note) <= 120),
  -- The change request's reason (versions after the first).
  reason text CHECK (length(reason) <= 500),
  inbox_request_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid,
  UNIQUE (plan_id, number)
);
SELECT app.enable_tenant_isolation('planning.plan_versions');
GRANT SELECT, INSERT, UPDATE ON planning.plan_versions TO whinmkt_app;
ALTER TABLE planning.plans ADD FOREIGN KEY (current_version_id) REFERENCES planning.plan_versions (id);
ALTER TABLE planning.plans ADD FOREIGN KEY (pending_version_id) REFERENCES planning.plan_versions (id);

CREATE TABLE planning.goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  version_id uuid NOT NULL REFERENCES planning.plan_versions (id),
  position integer NOT NULL,
  metric text NOT NULL CHECK (metric IN ('leads', 'mqls', 'sqls', 'won_deals', 'revenue', 'roi', 'custom')),
  -- Custom goals only.
  label text CHECK (length(label) <= 120),
  -- Counts: whole numbers; revenue: an amount in the plan's currency; ROI: a percentage.
  target_value numeric(18, 4) NOT NULL CHECK (target_value >= 0),
  target_date date NOT NULL,
  brand_id uuid REFERENCES tenant.brands (id),
  channel text CHECK (channel IN ('email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other')),
  -- Goals of a draft version are replaced, not edited: a replaced goal is kept, marked removed.
  removed boolean NOT NULL DEFAULT false,
  CHECK ((metric = 'custom') = (label IS NOT NULL))
);
SELECT app.enable_tenant_isolation('planning.goals');
CREATE INDEX goals_version_idx ON planning.goals (version_id, position);
-- UPDATE only to mark a draft version's replaced goals removed; rows of an approved version never change.
GRANT SELECT, INSERT, UPDATE ON planning.goals TO whinmkt_app;

CREATE TABLE planning.budget_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  version_id uuid NOT NULL REFERENCES planning.plan_versions (id),
  position integer NOT NULL,
  -- The period inside the plan: "Q1"…"Q4" of the plan's fiscal year, or "P1" for a custom period.
  period text NOT NULL CHECK (period ~ '^(Q[1-4]|P1)$'),
  -- The campaign slot ("Diwali offer"). M04 campaigns attach to a line by id (no FK yet).
  campaign_name text NOT NULL CHECK (length(campaign_name) BETWEEN 1 AND 120),
  campaign_id uuid,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other')),
  amount numeric(18, 4) NOT NULL CHECK (amount >= 0),
  -- Lines of a draft version are replaced, not edited: a replaced line is kept, marked removed.
  removed boolean NOT NULL DEFAULT false
);
SELECT app.enable_tenant_isolation('planning.budget_lines');
CREATE INDEX budget_lines_version_idx ON planning.budget_lines (version_id, position);
GRANT SELECT, INSERT, UPDATE ON planning.budget_lines TO whinmkt_app;

-- The plan's own history: every change to the plan, its goals and lines, with before and after.
-- Append-only (like the audit log, which gets an entry for each change too).
CREATE TABLE planning.history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  plan_id uuid NOT NULL REFERENCES planning.plans (id),
  version_number integer,
  event text NOT NULL CHECK (event ~ '^[a-z][a-z_]{0,39}$'),
  before jsonb,
  after jsonb,
  actor_id uuid,
  actor_name text,
  comment text CHECK (length(comment) <= 1000),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('planning.history');
CREATE INDEX history_plan_idx ON planning.history (plan_id, seq DESC);
GRANT SELECT, INSERT ON planning.history TO whinmkt_app;
CREATE FUNCTION planning.history_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Plan history is append-only' USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER history_append_only BEFORE UPDATE OR DELETE ON planning.history
  FOR EACH ROW EXECUTE FUNCTION planning.history_append_only();
