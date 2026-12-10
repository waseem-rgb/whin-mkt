-- Up Migration
-- M25-05: scheduled AI reports. A report is a name, up to 5 questions (each kept with the plan it
-- was read into, so a run needs no AI), a schedule in the company's time zone, a language, the
-- channels and the recipients (company members). Every delivery is recorded; the in-app copy is
-- kept for its recipient only.

CREATE TABLE insights.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 5),
  frequency text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  weekday smallint CHECK (weekday BETWEEN 1 AND 7),
  month_day smallint CHECK (month_day BETWEEN 1 AND 28),
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  channels text[] NOT NULL CHECK (cardinality(channels) BETWEEN 1 AND 4 AND channels <@ ARRAY['in_app', 'email', 'slack', 'whatsapp']),
  recipients uuid[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 50),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_run_on date,
  last_run_at timestamptz,
  created_by uuid NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((frequency = 'weekly') = (weekday IS NOT NULL)),
  CHECK ((frequency = 'monthly') = (month_day IS NOT NULL))
);
SELECT app.enable_tenant_isolation('insights.reports');
GRANT SELECT, INSERT, UPDATE, DELETE ON insights.reports TO whinmkt_app;

CREATE TABLE insights.report_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  report_id uuid NOT NULL REFERENCES insights.reports (id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  recipient_name text NOT NULL DEFAULT '',
  channel text NOT NULL CHECK (channel IN ('in_app', 'email', 'slack', 'whatsapp')),
  -- sent: delivered (email to the local test mailbox); practice: a practice mock recorded it, nothing left; skipped: the recipient may not read reports any more.
  status text NOT NULL CHECK (status IN ('sent', 'practice', 'skipped', 'failed')),
  detail text,
  body jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_deliveries_report_idx ON insights.report_deliveries (report_id, created_at DESC);
CREATE INDEX report_deliveries_recipient_idx ON insights.report_deliveries (tenant_id, recipient_id, created_at DESC);
SELECT app.enable_tenant_isolation('insights.report_deliveries');
GRANT SELECT, INSERT, DELETE ON insights.report_deliveries TO whinmkt_app;

-- The scheduler looks at every company with an active report (no company is open then).
CREATE FUNCTION insights.companies_with_reports() RETURNS TABLE (tenant_id uuid, time_zone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, insights, tenant AS $$
  SELECT c.id, c.time_zone FROM tenant.companies c WHERE EXISTS (SELECT 1 FROM insights.reports r WHERE r.tenant_id = c.id AND r.status = 'active')
$$;
REVOKE ALL ON FUNCTION insights.companies_with_reports() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insights.companies_with_reports() TO whinmkt_app;

-- Down Migration
DROP FUNCTION insights.companies_with_reports();
DROP TABLE insights.report_deliveries;
DROP TABLE insights.reports;
