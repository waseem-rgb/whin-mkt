-- Up Migration

-- M17-04 MCP server: a person's tokens for driving WHIN-MKT from an AI assistant (Claude or another
-- MCP client). A token acts only as its person, in one company, with that person's current role;
-- only its SHA-256 is stored (the token itself is shown once), it has a scope (read, or read and
-- propose changes), it always expires and it can be revoked at any time (WD-223, WD-224).

CREATE TABLE identity.assistant_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL REFERENCES identity.users (id),
  user_name text NOT NULL CHECK (length(user_name) <= 200),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- The first characters of the token ("whmkt_ab12"), so a person can tell their tokens apart.
  prefix text NOT NULL CHECK (prefix ~ '^whmkt_[A-Za-z0-9_-]{4}$'),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  scope text NOT NULL CHECK (scope IN ('read', 'write')),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  calls integer NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_by_name text CHECK (length(revoked_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX assistant_tokens_user_idx ON identity.assistant_tokens (tenant_id, user_id, created_at DESC);
SELECT app.enable_tenant_isolation('identity.assistant_tokens');
GRANT SELECT, INSERT, UPDATE ON identity.assistant_tokens TO whinmkt_app;

-- The company of a usable token's hash (not revoked, not expired), before any company is known.
CREATE FUNCTION identity.assistant_token_company(hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, identity AS $$
  SELECT tenant_id FROM identity.assistant_tokens WHERE token_hash = hash AND revoked_at IS NULL AND expires_at > now()
$$;
REVOKE ALL ON FUNCTION identity.assistant_token_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.assistant_token_company(text) TO whinmkt_app;

-- Down Migration
DROP FUNCTION identity.assistant_token_company(text);
DROP TABLE identity.assistant_tokens;
