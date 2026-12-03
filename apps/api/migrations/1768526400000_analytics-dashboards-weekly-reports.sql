-- Up Migration

-- M10-01: saved dashboards (built-in widgets in a simple grid), per person, optionally shared with
-- the company. Home figures themselves are read live from the reports' own sources (WD-120).
CREATE TABLE analytics.dashboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  owner_id uuid NOT NULL REFERENCES identity.users (id),
  owner_name text NOT NULL DEFAULT '' CHECK (length(owner_name) <= 200),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  -- [{ "id": "w1", "type": "figures" | "spend_revenue" | ..., "size": "small" | "wide" }, ...] in order.
  widgets jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(widgets) = 'array' AND jsonb_array_length(widgets) <= 12),
  shared boolean NOT NULL DEFAULT false,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text NOT NULL DEFAULT '' CHECK (length(updated_by_name) <= 200)
);
CREATE INDEX dashboards_owner_idx ON analytics.dashboards (tenant_id, owner_id);
SELECT app.enable_tenant_isolation('analytics.dashboards');
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.dashboards TO whinmkt_app;

-- M10-05: the Analyst agent's weekly report. When it is written (company time zone), and the
-- language of the Inbox copy (each emailed copy is in the member's own language).
CREATE TABLE analytics.report_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  enabled boolean NOT NULL DEFAULT true,
  -- ISO weekday: 1 = Monday … 7 = Sunday.
  weekday smallint NOT NULL DEFAULT 1 CHECK (weekday BETWEEN 1 AND 7),
  hour smallint NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '' CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('analytics.report_settings');
GRANT SELECT, INSERT, UPDATE ON analytics.report_settings TO whinmkt_app;

-- Who gets the report by email. No row: Owners get it, everyone else does not (WD-123).
CREATE TABLE analytics.report_subscriptions (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  subscribed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
SELECT app.enable_tenant_isolation('analytics.report_subscriptions');
GRANT SELECT, INSERT, UPDATE ON analytics.report_subscriptions TO whinmkt_app;

-- The reports. Only aggregated figures (counts and amounts per campaign, source and currency) and
-- the agent's words are kept: never a person.
CREATE TABLE analytics.weekly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  trigger text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  status text NOT NULL CHECK (status IN ('running', 'ready', 'failed', 'skipped')),
  -- Why it failed or was skipped (agent_off, agent_daily_cap, ai_budget_exceeded …).
  outcome_code text CHECK (outcome_code ~ '^[a-z_]{1,64}$'),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- The agent worked for this person (the Owner on a schedule, the person who pressed Run now).
  on_behalf_of uuid,
  on_behalf_of_name text NOT NULL DEFAULT '' CHECK (length(on_behalf_of_name) <= 200),
  figures jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(figures) = 'object'),
  -- { "en": { summary, changes[], best[], worst[], anomalies[], actions[], reasons[] }, "ar": … }
  texts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(texts) = 'object'),
  confidence numeric(3, 2) CHECK (confidence BETWEEN 0 AND 1),
  run_ids uuid[] NOT NULL DEFAULT '{}',
  inbox_request_id uuid,
  emailed integer NOT NULL DEFAULT 0 CHECK (emailed >= 0),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX weekly_reports_recent_idx ON analytics.weekly_reports (tenant_id, created_at DESC);
-- One scheduled report per company and week, even with two API processes.
CREATE UNIQUE INDEX weekly_reports_schedule_idx ON analytics.weekly_reports (tenant_id, period_from) WHERE trigger = 'schedule';
SELECT app.enable_tenant_isolation('analytics.weekly_reports');
GRANT SELECT, INSERT, UPDATE ON analytics.weekly_reports TO whinmkt_app;

-- The scheduler looks at every company once in a while (no company is open then): the companies
-- whose report is switched on, with their time zone and schedule. Names nothing else.
CREATE FUNCTION analytics.companies_for_weekly_report() RETURNS TABLE (tenant_id uuid, time_zone text, weekday smallint, hour smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, analytics, tenant AS $$
  SELECT c.id, c.time_zone, coalesce(s.weekday, 1::smallint), coalesce(s.hour, 8::smallint)
    FROM tenant.companies c LEFT JOIN analytics.report_settings s ON s.tenant_id = c.id
   WHERE coalesce(s.enabled, true)
$$;
REVOKE ALL ON FUNCTION analytics.companies_for_weekly_report() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.companies_for_weekly_report() TO whinmkt_app;

-- Down Migration

DROP FUNCTION analytics.companies_for_weekly_report();
DROP TABLE analytics.weekly_reports;
DROP TABLE analytics.report_subscriptions;
DROP TABLE analytics.report_settings;
DROP TABLE analytics.dashboards;
