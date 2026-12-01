-- Up Migration

-- M00-04: people, sign-in and who belongs to which company.
-- The first tables are the ones the Better Auth sign-in library expects (as in WHIN-Finance);
-- their columns must match its schema. Passwords are stored only as Argon2id hashes
-- (accounts.password); two-step codes are stored hashed in verifications by the library.
CREATE SCHEMA identity;
GRANT USAGE ON SCHEMA identity TO whinmkt_app;

-- The signed-in person the current transaction works for (set_config('app.user_id', ..., true)),
-- or NULL when none is set. Used by the "your own memberships" policy below.
CREATE FUNCTION app.current_user_id_or_null() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;
REVOKE ALL ON FUNCTION app.current_user_id_or_null() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_id_or_null() TO whinmkt_app;

CREATE TABLE identity.users (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  -- Every local sign-in asks for a code by email after the password (two-step, always on).
  two_factor_enabled boolean NOT NULL DEFAULT true,
  -- local = email + password + emailed code; whinerp = shared WHINERP sign-in (later, see
  -- docs/integrations/whinerp-sso.md). Same table either way.
  auth_provider text NOT NULL DEFAULT 'local' CHECK (auth_provider IN ('local', 'whinerp')),
  -- The person's own settings, the same on every device.
  preferred_language text NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'ar', 'hi')),
  theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  -- App ids in the person's order; NULL = not chosen yet (the default list).
  favourites jsonb CHECK (favourites IS NULL OR jsonb_typeof(favourites) = 'array')
);

CREATE TABLE identity.sessions (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  -- The company this session works in. Only set by the API after checking membership.
  active_tenant_id uuid
);
CREATE INDEX sessions_user_id_idx ON identity.sessions (user_id);

CREATE TABLE identity.accounts (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (provider_id, account_id)
);
CREATE INDEX accounts_user_id_idx ON identity.accounts (user_id);

-- Waiting two-step sign-ins and their codes (hashed), kept by the library.
CREATE TABLE identity.verifications (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX verifications_identifier_idx ON identity.verifications (identifier);

-- Attempt counters per address and path (the library's rate limits).
CREATE TABLE identity.rate_limits (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  key text NOT NULL UNIQUE,
  count integer NOT NULL,
  last_request bigint NOT NULL
);

-- The two-step add-on's table (authenticator apps are not offered; it also counts wrong codes).
CREATE TABLE identity.two_factors (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  secret text NOT NULL,
  backup_codes text NOT NULL,
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  verified boolean DEFAULT true,
  failed_verification_count integer DEFAULT 0,
  locked_until timestamptz
);
CREATE INDEX two_factors_user_id_idx ON identity.two_factors (user_id);

-- Wrong passwords per email, from any address: too many lock that email for 15 minutes.
CREATE TABLE identity.sign_in_failures (
  email text PRIMARY KEY,
  failures integer NOT NULL,
  first_failure_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON identity.users, identity.sessions, identity.accounts, identity.verifications,
     identity.rate_limits, identity.two_factors, identity.sign_in_failures
  TO whinmkt_app;

-- Who belongs to which company, with a role key (REQUIREMENTS §2; M00-05 adds permissions).
-- Company-owned: a company sees only its own members. A person may also read their own
-- memberships in every company (to sign in and switch company), and nothing else.
CREATE TABLE identity.memberships (
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  role text NOT NULL CHECK (role IN ('owner', 'marketing_manager', 'marketer', 'viewer', 'agency')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tenant_id)
);
SELECT app.enable_tenant_isolation('identity.memberships');
CREATE POLICY own_memberships ON identity.memberships FOR SELECT
  USING (user_id = app.current_user_id_or_null());
GRANT SELECT, INSERT, UPDATE ON identity.memberships TO whinmkt_app;

-- Invitations by email. The link carries a random token; only its SHA-256 hash is stored.
CREATE TABLE identity.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  email text NOT NULL CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('owner', 'marketing_manager', 'marketer', 'viewer', 'agency')),
  token_hash text NOT NULL UNIQUE,
  -- Seven days from the last send.
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  cancelled_at timestamptz,
  invited_by uuid REFERENCES identity.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- At most one open invitation per email in a company.
CREATE UNIQUE INDEX invitations_open_unique ON identity.invitations (tenant_id, email)
  WHERE accepted_at IS NULL AND cancelled_at IS NULL;
SELECT app.enable_tenant_isolation('identity.invitations');
GRANT SELECT, INSERT, UPDATE ON identity.invitations TO whinmkt_app;

-- Down Migration

DROP SCHEMA identity CASCADE;
DROP FUNCTION app.current_user_id_or_null();
