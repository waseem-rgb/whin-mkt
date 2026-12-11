-- Up Migration

-- M21-03: the identity graph. Identifiers gain device ids (hashed like anonymous ids); possible
-- matches between profiles are kept with their score and every signal's points, for a person to
-- merge or dismiss (nothing is merged automatically, WD-251). The company sets the threshold.

ALTER TABLE cdp.identifiers DROP CONSTRAINT identifiers_kind_check;
ALTER TABLE cdp.identifiers ADD CONSTRAINT identifiers_kind_check CHECK (kind IN ('anonymous_id', 'user_id', 'device_id'));

-- The mailbox behind an address ("+tag" removed; Gmail ignores dots), indexed for matching.
CREATE FUNCTION cdp.canonical_email(email text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN email IS NULL OR position('@' IN email) = 0 THEN NULL
    WHEN lower(split_part(email, '@', 2)) IN ('gmail.com', 'googlemail.com')
      THEN replace(regexp_replace(lower(split_part(email, '@', 1)), '\+.*$', ''), '.', '') || '@gmail.com'
    ELSE regexp_replace(lower(split_part(email, '@', 1)), '\+.*$', '') || '@' || lower(split_part(email, '@', 2))
  END
$$;
GRANT EXECUTE ON FUNCTION cdp.canonical_email(text) TO whinmkt_app;
CREATE INDEX contacts_canonical_email_idx ON contacts.contacts (tenant_id, cdp.canonical_email(email)) WHERE email IS NOT NULL AND status = 'active';

CREATE TABLE cdp.identity_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- Suggestions at or above this score are shown in Audience › Possible matches.
  threshold integer NOT NULL DEFAULT 85 CHECK (threshold BETWEEN 50 AND 100),
  -- The nightly batch's place in the company's contacts (by contacts.contacts.seq).
  scan_after bigint NOT NULL DEFAULT 0,
  last_scan_at timestamptz,
  updated_by_name text CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('cdp.identity_settings');
GRANT SELECT, INSERT, UPDATE ON cdp.identity_settings TO whinmkt_app;

-- One row per pair of profiles (contact_a < contact_b). status: open (to decide), merged, dismissed
-- (never suggested again), gone (no longer scores, or one of them was archived).
CREATE TABLE cdp.match_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_a uuid NOT NULL REFERENCES contacts.contacts (id),
  contact_b uuid NOT NULL REFERENCES contacts.contacts (id),
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  -- [{ code, points }]: every signal that counted.
  signals jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(signals) = 'array'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'dismissed', 'gone')),
  found_by text NOT NULL CHECK (found_by IN ('event', 'nightly', 'scan')),
  decided_by uuid,
  decided_by_name text CHECK (length(decided_by_name) <= 200),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_a < contact_b),
  UNIQUE (tenant_id, contact_a, contact_b)
);
CREATE INDEX match_suggestions_open_idx ON cdp.match_suggestions (tenant_id, score DESC) WHERE status = 'open';
CREATE INDEX match_suggestions_b_idx ON cdp.match_suggestions (tenant_id, contact_b);
SELECT app.enable_tenant_isolation('cdp.match_suggestions');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.match_suggestions TO whinmkt_app;

-- Companies with contacts (the nightly batch), before any company is known.
CREATE FUNCTION cdp.companies_with_contacts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, contacts AS $$
  SELECT DISTINCT tenant_id FROM contacts.contacts WHERE status = 'active'
$$;
REVOKE ALL ON FUNCTION cdp.companies_with_contacts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdp.companies_with_contacts() TO whinmkt_app;

-- Down Migration
DROP FUNCTION cdp.companies_with_contacts();
DROP TABLE cdp.match_suggestions;
DROP TABLE cdp.identity_settings;
DROP INDEX contacts.contacts_canonical_email_idx;
DROP FUNCTION cdp.canonical_email(text);
DELETE FROM cdp.identifiers WHERE kind = 'device_id';
ALTER TABLE cdp.identifiers DROP CONSTRAINT identifiers_kind_check;
ALTER TABLE cdp.identifiers ADD CONSTRAINT identifiers_kind_check CHECK (kind IN ('anonymous_id', 'user_id'));
