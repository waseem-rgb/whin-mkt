-- Up Migration

-- M23-08 the content memory: per company, the template text of its sent emails and WhatsApp / SMS
-- broadcasts with how many they were sent to and the click rate, and its Ready studio pieces. Built
-- in-house and refreshed daily (job queue) or on Refresh now; an item can be left out (audited).
-- Template text only: never a filled-in message, so no personal data.

CREATE TABLE studio.memory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  source text NOT NULL CHECK (source IN ('email', 'broadcast', 'piece')),
  source_id uuid NOT NULL,
  -- email, whatsapp, sms, or the piece's kind.
  channel text NOT NULL CHECK (channel ~ '^[a-z_]{2,30}$'),
  language text NOT NULL CHECK (language ~ '^[a-z]{2}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  text text NOT NULL CHECK (length(text) <= 6000),
  recipients integer NOT NULL DEFAULT 0 CHECK (recipients >= 0),
  clicks integer NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  -- Clicks / recipients; null for pieces (never sent).
  click_rate numeric(8, 6) CHECK (click_rate IS NULL OR click_rate BETWEEN 0 AND 1),
  sent_at timestamptz,
  excluded boolean NOT NULL DEFAULT false,
  excluded_by uuid,
  excluded_by_name text,
  excluded_at timestamptz,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, source_id)
);
SELECT app.enable_tenant_isolation('studio.memory_items');
GRANT SELECT, INSERT, UPDATE, DELETE ON studio.memory_items TO whinmkt_app;

CREATE TABLE studio.memory_state (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  refreshed_at timestamptz NOT NULL,
  refreshed_by text NOT NULL CHECK (refreshed_by IN ('job', 'person')),
  items integer NOT NULL DEFAULT 0
);
SELECT app.enable_tenant_isolation('studio.memory_state');
GRANT SELECT, INSERT, UPDATE ON studio.memory_state TO whinmkt_app;

-- The daily loop queues one refresh per company (as predict.companies()).
CREATE FUNCTION studio.companies() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tenant AS $$
  SELECT id FROM tenant.companies
$$;
REVOKE ALL ON FUNCTION studio.companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.companies() TO whinmkt_app;

-- Down Migration
DROP FUNCTION studio.companies();
DROP TABLE studio.memory_state;
DROP TABLE studio.memory_items;
