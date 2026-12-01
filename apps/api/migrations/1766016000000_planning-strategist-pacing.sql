-- Up Migration

-- M03-05: the Strategist agent's plan drafts. A draft is what the agent proposed, kept exactly as
-- the checks accepted it, so "Use this draft" creates the plan from the reviewed draft (never from
-- what a browser sends back). Only the person who asked sees and uses it. Nothing is deleted.
CREATE TABLE planning.plan_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  run_id uuid,
  -- The person's request: goal, budget, period, country, brand, notes.
  request jsonb NOT NULL,
  -- The checked draft and how it was reviewed (confidence, reasons, seasons, warnings).
  draft jsonb NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'used', 'dismissed')),
  plan_id uuid REFERENCES planning.plans (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
SELECT app.enable_tenant_isolation('planning.plan_drafts');
CREATE INDEX plan_drafts_user_idx ON planning.plan_drafts (tenant_id, user_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON planning.plan_drafts TO whinmkt_app;

-- M03-06: pacing alerts per budget line slot of an approved plan. At most one active (open or
-- acknowledged) alert per slot and level; the daily check refreshes its figures (checked_on) and
-- resolves it when the line is back on pace. An open alert has an Inbox notice.
CREATE TABLE planning.pacing_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  plan_id uuid NOT NULL REFERENCES planning.plans (id),
  slot_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN ('used_80', 'over_forecast')),
  period text NOT NULL,
  campaign_name text NOT NULL,
  channel text NOT NULL,
  budget numeric(18, 4) NOT NULL,
  used numeric(18, 4) NOT NULL,
  forecast numeric(18, 4) NOT NULL,
  raised_on date NOT NULL,
  checked_on date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  inbox_request_id uuid,
  acknowledged_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('planning.pacing_alerts');
CREATE UNIQUE INDEX pacing_alerts_active_idx ON planning.pacing_alerts (tenant_id, slot_id, level) WHERE status <> 'resolved';
CREATE INDEX pacing_alerts_plan_idx ON planning.pacing_alerts (tenant_id, plan_id, status);
GRANT SELECT, INSERT, UPDATE ON planning.pacing_alerts TO whinmkt_app;

-- The daily pacing check runs for each company with an approved plan.
CREATE FUNCTION planning.companies_to_pace() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, planning AS $$
  SELECT DISTINCT tenant_id FROM planning.plans WHERE status = 'approved'
$$;
REVOKE ALL ON FUNCTION planning.companies_to_pace() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION planning.companies_to_pace() TO whinmkt_app;

-- Down Migration

DROP FUNCTION planning.companies_to_pace();
DROP TABLE planning.pacing_alerts;
DROP TABLE planning.plan_drafts;
