-- Up Migration

-- M04-01, M04-04, M04-06: campaigns, their activity log, the company's approval rules and each
-- person's saved list views. A campaign links to a plan, optionally one of its goals, and a budget
-- line SLOT (the stable slot_id from planning). The link lives on the campaign side only: a plan
-- version in force is locked in the database (planning.refuse_locked_content_update), so
-- planning.budget_lines.campaign_id is never written; the plan hierarchy reads campaigns by slot.
CREATE SCHEMA campaigns;
GRANT USAGE ON SCHEMA campaigns TO whinmkt_app;

CREATE TABLE campaigns.campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  objective text NOT NULL CHECK (objective IN ('awareness', 'leads', 'sales', 'retention', 'event', 'other')),
  plan_id uuid REFERENCES planning.plans (id),
  -- A goal of the plan's version in force when it was chosen (goals are copied per version).
  goal_id uuid,
  -- The budget line slot (stable across plan versions). Needs a plan.
  slot_id uuid,
  CHECK (slot_id IS NULL OR plan_id IS NOT NULL),
  CHECK (goal_id IS NULL OR plan_id IS NOT NULL),
  -- Lists and segments (segments.segments ids); the consent filter applies by default.
  segment_ids uuid[] NOT NULL DEFAULT '{}',
  channels text[] NOT NULL DEFAULT '{}' CHECK (channels <@ ARRAY['email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other']::text[]),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 2000),
  -- Dates in the company's time zone.
  starts_on date,
  ends_on date,
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  budget numeric(18, 4) CHECK (budget >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- Contacts whose source is this code count as the campaign's leads (until M08 attribution).
  lead_source text CHECK (lead_source ~ '^[a-z][a-z0-9_]{0,39}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'scheduled', 'running', 'paused', 'completed', 'archived')),
  -- Bumped by every change to audience, budget, dates, channels or message after the first submit.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  approved_version integer,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz,
  -- How it was cleared: 'inbox' (an approver), 'within_rules' (no approval needed).
  approval_mode text CHECK (approval_mode IN ('inbox', 'within_rules')),
  inbox_request_id uuid,
  -- The values last approved, for the diff when a change needs approval again.
  approved_snapshot jsonb,
  owner_id uuid NOT NULL,
  owner_name text NOT NULL DEFAULT '',
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('campaigns.campaigns');
CREATE INDEX campaigns_tenant_idx ON campaigns.campaigns (tenant_id, status, starts_on);
CREATE INDEX campaigns_slot_idx ON campaigns.campaigns (tenant_id, plan_id, slot_id);
GRANT SELECT, INSERT, UPDATE ON campaigns.campaigns TO whinmkt_app;

-- The campaign's own log (plan history style). Append-only, like the audit log.
CREATE TABLE campaigns.activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  campaign_id uuid NOT NULL REFERENCES campaigns.campaigns (id),
  version integer,
  event text NOT NULL CHECK (event ~ '^[a-z][a-z_]{0,39}$'),
  before jsonb,
  after jsonb,
  actor_id uuid,
  actor_name text,
  comment text CHECK (length(comment) <= 1000),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('campaigns.activity');
CREATE INDEX activity_campaign_idx ON campaigns.activity (campaign_id, seq DESC);
GRANT SELECT, INSERT ON campaigns.activity TO whinmkt_app;
CREATE FUNCTION campaigns.activity_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Campaign activity log is append-only' USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER activity_append_only BEFORE UPDATE OR DELETE ON campaigns.activity
  FOR EACH ROW EXECUTE FUNCTION campaigns.activity_append_only();

-- M04-04: the company's campaign approval rules (one row per company; none = the defaults:
-- approval when the audience is over 5,000 or the budget over 1,00,000 of the company currency).
CREATE TABLE campaigns.approval_rules (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  always boolean NOT NULL DEFAULT false,
  max_audience integer CHECK (max_audience BETWEEN 0 AND 2000000000),
  max_budget numeric(18, 4) CHECK (max_budget >= 0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('campaigns.approval_rules');
GRANT SELECT, INSERT, UPDATE ON campaigns.approval_rules TO whinmkt_app;

-- M04-06: a person's named views of the campaign list (filters, search, sort).
CREATE TABLE campaigns.saved_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  query jsonb NOT NULL DEFAULT '{}',
  shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, name)
);
SELECT app.enable_tenant_isolation('campaigns.saved_views');
-- DELETE: a person removes their own view (nothing else in this schema is ever deleted).
GRANT SELECT, INSERT, UPDATE, DELETE ON campaigns.saved_views TO whinmkt_app;

-- The scheduler (every minute): companies with campaigns that may change status by date.
CREATE FUNCTION campaigns.companies_with_dated() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, campaigns AS $$
  SELECT DISTINCT tenant_id FROM campaigns.campaigns WHERE status IN ('scheduled', 'running', 'paused')
$$;
REVOKE ALL ON FUNCTION campaigns.companies_with_dated() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION campaigns.companies_with_dated() TO whinmkt_app;

-- Down Migration

DROP SCHEMA campaigns CASCADE;
