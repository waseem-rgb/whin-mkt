-- Up Migration
-- M25-07: anomaly alerts. Settings per company (on by default, normal sensitivity) and the alerts:
-- one per metric, currency and day, never repeated.

CREATE TABLE insights.anomaly_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  enabled boolean NOT NULL DEFAULT true,
  sensitivity text NOT NULL DEFAULT 'normal' CHECK (sensitivity IN ('low', 'normal', 'high')),
  last_checked_on date,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('insights.anomaly_settings');
GRANT SELECT, INSERT, UPDATE ON insights.anomaly_settings TO whinmkt_app;

CREATE TABLE insights.anomalies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  metric text NOT NULL CHECK (metric ~ '^[a-z_]{1,40}$'),
  -- '' when the metric has no currency.
  currency text NOT NULL DEFAULT '' CHECK (currency = '' OR currency ~ '^[A-Z]{3}$'),
  day date NOT NULL,
  value numeric NOT NULL,
  median numeric NOT NULL,
  low numeric NOT NULL,
  high numeric NOT NULL,
  score numeric NOT NULL,
  direction text NOT NULL CHECK (direction IN ('up', 'down')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed')),
  inbox_request_id uuid,
  dismissed_by_name text,
  dismissed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, metric, currency, day)
);
CREATE INDEX anomalies_day_idx ON insights.anomalies (tenant_id, day DESC);
SELECT app.enable_tenant_isolation('insights.anomalies');
GRANT SELECT, INSERT, UPDATE ON insights.anomalies TO whinmkt_app;

-- The scheduler looks at every company whose alerts are on (no company is open then).
CREATE FUNCTION insights.companies_for_anomalies() RETURNS TABLE (tenant_id uuid, time_zone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, insights, tenant AS $$
  SELECT c.id, c.time_zone FROM tenant.companies c LEFT JOIN insights.anomaly_settings s ON s.tenant_id = c.id WHERE coalesce(s.enabled, true)
$$;
REVOKE ALL ON FUNCTION insights.companies_for_anomalies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insights.companies_for_anomalies() TO whinmkt_app;

-- Down Migration
DROP FUNCTION insights.companies_for_anomalies();
DROP TABLE insights.anomalies;
DROP TABLE insights.anomaly_settings;
