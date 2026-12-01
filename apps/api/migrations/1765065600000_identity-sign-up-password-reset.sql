-- Up Migration

-- M00-11: company sign-up and password reset.

-- A sign-up waiting for its emailed code. Nothing else exists until the code is entered; then the
-- company, its first brand, the owner and their membership are created in one transaction. Rows
-- expire after 24 hours and are cleaned the next time someone signs up. Not company data (there
-- is no company yet): no tenant_id. The password is kept only as its Argon2id hash, the code only
-- as a keyed hash.
CREATE TABLE identity.pending_sign_ups (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  company_name text NOT NULL CHECK (length(btrim(company_name)) BETWEEN 1 AND 120),
  country text NOT NULL CHECK (country IN ('IN', 'AE')),
  owner_name text NOT NULL CHECK (length(btrim(owner_name)) BETWEEN 1 AND 120),
  password_hash text NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  code_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pending_sign_ups_email_idx ON identity.pending_sign_ups (email);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.pending_sign_ups TO whinmkt_app;

-- Password reset links: one at a time per person, 30 minutes, single use; only the SHA-256 hash
-- of the link's random token is stored.
CREATE TABLE identity.password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_id_idx ON identity.password_resets (user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.password_resets TO whinmkt_app;

-- Down Migration

DROP TABLE identity.password_resets;
DROP TABLE identity.pending_sign_ups;
