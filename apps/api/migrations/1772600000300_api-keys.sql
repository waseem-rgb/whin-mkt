-- Up Migration

-- M22-09: the public API's keys. A key belongs to one company and acts as the person who made it,
-- with that person's role at the time of each call; its scopes can only narrow that. Only the key's
-- SHA-256 is kept (the key is shown once); it has an expiry, a per-minute limit and can be revoked.

CREATE TABLE integrations.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  -- "whapi_" and the first 6 characters after it: shown so people can tell keys apart.
  prefix text NOT NULL CHECK (prefix ~ '^whapi_[A-Za-z0-9_-]{6}$'),
  key_hash text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 5 AND scopes <@ ARRAY['contacts:read', 'contacts:write', 'events:write', 'segments:read', 'campaigns:read']::text[]),
  per_minute integer NOT NULL DEFAULT 120 CHECK (per_minute IN (60, 120, 600)),
  -- The person the key acts as (their role today decides what it may still do).
  user_id uuid NOT NULL REFERENCES identity.users (id),
  user_name text NOT NULL CHECK (length(user_name) BETWEEN 1 AND 200),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  calls bigint NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_by_name text CHECK (length(revoked_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_tenant_idx ON integrations.api_keys (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('integrations.api_keys');
GRANT SELECT, INSERT, UPDATE ON integrations.api_keys TO whinmkt_app;

-- Which company a presented key belongs to (before the company is known): active keys only.
CREATE FUNCTION integrations.api_key_company(hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integrations AS $$
  SELECT tenant_id FROM integrations.api_keys WHERE key_hash = hash AND revoked_at IS NULL AND expires_at > now()
$$;
REVOKE ALL ON FUNCTION integrations.api_key_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integrations.api_key_company(text) TO whinmkt_app;

-- Down Migration
DROP FUNCTION integrations.api_key_company(text);
DROP TABLE integrations.api_keys;
