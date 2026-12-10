-- Up Migration
-- M25-06: the daily AI briefing. Each person's own settings (off until they switch it on) and their
-- briefings, one per day, kept for that person only.

CREATE TABLE insights.briefing_settings (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  hour smallint NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  channels text[] NOT NULL DEFAULT ARRAY['in_app'] CHECK (cardinality(channels) BETWEEN 1 AND 4 AND channels <@ ARRAY['in_app', 'email', 'slack', 'whatsapp']),
  last_sent_on date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
SELECT app.enable_tenant_isolation('insights.briefing_settings');
GRANT SELECT, INSERT, UPDATE ON insights.briefing_settings TO whinmkt_app;

CREATE TABLE insights.briefings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL,
  day date NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  body jsonb NOT NULL,
  deliveries jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, day)
);
SELECT app.enable_tenant_isolation('insights.briefings');
GRANT SELECT, INSERT, UPDATE ON insights.briefings TO whinmkt_app;

-- The scheduler: every person with the briefing on, with their company's time zone.
CREATE FUNCTION insights.briefing_people() RETURNS TABLE (tenant_id uuid, user_id uuid, time_zone text, hour smallint, last_sent_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, insights, tenant AS $$
  SELECT s.tenant_id, s.user_id, c.time_zone, s.hour, s.last_sent_on FROM insights.briefing_settings s JOIN tenant.companies c ON c.id = s.tenant_id WHERE s.enabled
$$;
REVOKE ALL ON FUNCTION insights.briefing_people() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insights.briefing_people() TO whinmkt_app;

-- Down Migration
DROP FUNCTION insights.briefing_people();
DROP TABLE insights.briefings;
DROP TABLE insights.briefing_settings;
