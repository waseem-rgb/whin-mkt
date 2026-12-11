-- Up Migration

-- M21-01: the customer data platform's Events API. A company makes a write key per source (its
-- server, website or apps); only the key's SHA-256 is stored (the key is shown once). Sources send
-- track / identify / page / screen calls; kept events are written here and to the event log, and a
-- known person's events go on the contact timeline (WD-246..WD-249).
CREATE SCHEMA cdp;
GRANT USAGE ON SCHEMA cdp TO whinmkt_app;

CREATE TABLE cdp.sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- server keys are secret; the others live in a web page or an app and are public (WD-247).
  platform text NOT NULL CHECK (platform IN ('server', 'javascript', 'ios', 'android', 'flutter', 'react_native')),
  -- New contacts made by a server source's identify calls belong to this brand.
  brand_id uuid REFERENCES tenant.brands (id),
  -- The first characters of the key ("whcdp_ab12"), so people can tell keys apart.
  prefix text NOT NULL CHECK (prefix ~ '^whcdp_[A-Za-z0-9_-]{4}$'),
  key_hash text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  -- Browser sources: the web origins allowed to send with this key (empty: any).
  allowed_origins text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_origins) <= 20),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_event_at timestamptz,
  revoked_at timestamptz,
  revoked_by_name text CHECK (length(revoked_by_name) <= 200)
);
CREATE INDEX sources_tenant_idx ON cdp.sources (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('cdp.sources');
GRANT SELECT, INSERT, UPDATE ON cdp.sources TO whinmkt_app;

-- The company and source of a usable key's hash (not revoked), before any company is known.
CREATE FUNCTION cdp.source_by_key(hash text) RETURNS TABLE (id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, cdp AS $$
  SELECT s.id, s.tenant_id FROM cdp.sources s WHERE s.key_hash = hash AND s.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION cdp.source_by_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdp.source_by_key(text) TO whinmkt_app;

-- The identity graph's identifiers (M21-01 keeps anonymous ids and user ids; M21-03 adds the rest).
-- An anonymous id is kept only as a keyed hash; user_id is the company's own id for the person.
-- contact_id is null while nobody is known. user_hint: the user id last seen with an anonymous id.
CREATE TABLE cdp.identifiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('anonymous_id', 'user_id')),
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 200),
  contact_id uuid REFERENCES contacts.contacts (id),
  user_hint text CHECK (length(user_hint) <= 200),
  source_id uuid REFERENCES cdp.sources (id),
  -- How the link to the contact was made (server_identify, user_id, merge…), for the Identity card.
  linked_via text CHECK (length(linked_via) <= 40),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, value)
);
CREATE INDEX identifiers_contact_idx ON cdp.identifiers (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX identifiers_hint_idx ON cdp.identifiers (tenant_id, user_hint) WHERE user_hint IS NOT NULL;
SELECT app.enable_tenant_isolation('cdp.identifiers');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.identifiers TO whinmkt_app;

-- Kept events. Properties never hold values that look like emails or phone numbers (masked).
CREATE TABLE cdp.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  source_id uuid NOT NULL REFERENCES cdp.sources (id),
  message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 100),
  type text NOT NULL CHECK (type IN ('track', 'identify', 'page', 'screen')),
  name text CHECK (length(name) <= 80),
  anonymous_id text CHECK (length(anonymous_id) <= 200),
  user_id text CHECK (length(user_id) <= 200),
  contact_id uuid REFERENCES contacts.contacts (id),
  properties jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object'),
  -- Page path, screen name, app and library (no address, no user agent).
  context jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(context) = 'object'),
  consent jsonb NOT NULL DEFAULT '{}'::jsonb,
  on_timeline boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_id, message_id)
);
CREATE INDEX events_received_idx ON cdp.events (tenant_id, received_at DESC);
CREATE INDEX events_anonymous_idx ON cdp.events (tenant_id, anonymous_id) WHERE anonymous_id IS NOT NULL;
CREATE INDEX events_contact_idx ON cdp.events (tenant_id, contact_id, occurred_at DESC) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('cdp.events');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.events TO whinmkt_app;

-- Numbers per source per day (UTC): received, kept, counted only (no consent), duplicates, and the
-- refusals by reason ({"privacy_signal": 3, "invalid": 1}).
CREATE TABLE cdp.daily_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  source_id uuid NOT NULL REFERENCES cdp.sources (id),
  day date NOT NULL,
  received integer NOT NULL DEFAULT 0,
  kept integer NOT NULL DEFAULT 0,
  counted integer NOT NULL DEFAULT 0,
  duplicates integer NOT NULL DEFAULT 0,
  refused jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (source_id, day)
);
SELECT app.enable_tenant_isolation('cdp.daily_stats');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.daily_stats TO whinmkt_app;

-- The companies with CDP data (the retention loop), before any company is known.
CREATE FUNCTION cdp.companies_with_data() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, cdp AS $$
  SELECT DISTINCT tenant_id FROM cdp.sources
$$;
REVOKE ALL ON FUNCTION cdp.companies_with_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdp.companies_with_data() TO whinmkt_app;

-- Down Migration
DROP FUNCTION cdp.companies_with_data();
DROP TABLE cdp.daily_stats;
DROP TABLE cdp.events;
DROP TABLE cdp.identifiers;
DROP FUNCTION cdp.source_by_key(text);
DROP TABLE cdp.sources;
DROP SCHEMA cdp;
