-- Up Migration

-- Platform admin hardening (review of 1770500000000_platform-admin.sql):
-- 1. Every SECURITY DEFINER function searches pg_temp LAST, so nobody can shadow a name with a
--    temporary object; purge_company refuses a company that is not marked 'deleted'.
-- 2. Platform admins add an authenticator app (TOTP) on top of the emailed code: the secret
--    (sealed with INTEGRATIONS_KEY) and the sessions that passed it.
-- 3. The site reset closes sign-up while it runs and records its progress, so it can be resumed.

CREATE OR REPLACE FUNCTION platform.user_blocked(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.memberships m WHERE m.user_id = target)
     AND NOT EXISTS (
       SELECT 1 FROM identity.memberships m
       LEFT JOIN platform.company_status s ON s.company_id = m.tenant_id
       WHERE m.user_id = target AND s.company_id IS NULL
     )
$$;
REVOKE ALL ON FUNCTION platform.user_blocked(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.user_blocked(uuid) TO whinmkt_app;

-- The site's figures for the overview.
CREATE OR REPLACE FUNCTION platform.overview(since timestamptz)
RETURNS TABLE (companies bigint, disabled bigint, users bigint, recent_sign_ups bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
  SELECT
    (SELECT count(*) FROM tenant.companies c WHERE NOT EXISTS (SELECT 1 FROM platform.company_status s WHERE s.company_id = c.id AND s.status = 'deleted')),
    (SELECT count(*) FROM platform.company_status WHERE status = 'disabled'),
    (SELECT count(*) FROM identity.users),
    (SELECT count(*) FROM tenant.companies c WHERE c.created_at >= since)
$$;
REVOKE ALL ON FUNCTION platform.overview(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.overview(timestamptz) TO whinmkt_app;

-- Every company with its first owner's email, its member count and its status.
CREATE OR REPLACE FUNCTION platform.companies()
RETURNS TABLE (id uuid, display_name text, legal_name text, country text, created_at timestamptz, owner_email text, user_count bigint, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
  SELECT c.id, c.display_name, c.legal_name, c.country, c.created_at,
    (SELECT u.email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
      WHERE m.tenant_id = c.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1),
    (SELECT count(*) FROM identity.memberships m WHERE m.tenant_id = c.id),
    coalesce(s.status, 'active')
  FROM tenant.companies c
  LEFT JOIN platform.company_status s ON s.company_id = c.id
  ORDER BY c.created_at DESC, c.id
$$;
REVOKE ALL ON FUNCTION platform.companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.companies() TO whinmkt_app;

-- One company's people and roles.
CREATE OR REPLACE FUNCTION platform.company_members(target uuid)
RETURNS TABLE (user_id uuid, name text, email text, role text, joined_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
  SELECT u.id, u.name, u.email, m.role, m.created_at
  FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
  WHERE m.tenant_id = target
  ORDER BY m.created_at, u.email
$$;
REVOKE ALL ON FUNCTION platform.company_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.company_members(uuid) TO whinmkt_app;

CREATE OR REPLACE FUNCTION platform.purge_company(target uuid, keep text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, pg_temp AS $$
DECLARE
  item record;
  removed integer := 0;
  count_now integer;
  members uuid[];
  person uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenant.companies WHERE id = target) THEN
    RETURN 0;
  END IF;
  -- Only a company the platform team marked deleted (review: never a live company by mistake).
  IF NOT EXISTS (SELECT 1 FROM platform.company_status WHERE company_id = target AND status = 'deleted') THEN
    RAISE EXCEPTION 'company % is not marked deleted: refusing to purge it', target USING ERRCODE = 'check_violation';
  END IF;
  -- Nobody adds rows for this company while it is being removed.
  PERFORM 1 FROM tenant.companies WHERE id = target FOR UPDATE;
  SELECT array_agg(user_id) INTO members FROM identity.memberships WHERE tenant_id = target;
  -- Row-level security sees this company only (the definer bypasses it anyway as a superuser).
  PERFORM set_config('app.tenant_id', target::text, true);
  SET LOCAL session_replication_role = replica;
  FOR item IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r'
      AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'platform')
      AND NOT (n.nspname = 'tenant' AND c.relname = 'companies')
  LOOP
    EXECUTE format('DELETE FROM %I.%I WHERE tenant_id = $1', item.schema_name, item.table_name) USING target;
    GET DIAGNOSTICS count_now = ROW_COUNT;
    removed := removed + count_now;
  END LOOP;
  DELETE FROM platform.company_status WHERE company_id = target;
  DELETE FROM tenant.companies WHERE id = target;
  SET LOCAL session_replication_role = origin;

  -- Nothing of the company may be left (a table added later without tenant_id would show here).
  FOR item IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'platform')
  LOOP
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE tenant_id = $1', item.schema_name, item.table_name) INTO count_now USING target;
    IF count_now > 0 THEN
      RAISE EXCEPTION 'purge left % rows in %.%', count_now, item.schema_name, item.table_name;
    END IF;
  END LOOP;

  -- People who now belong to no company go too (their sign-in rows cascade), except the platform
  -- admins. Someone another company's data still points at is kept (and has no company).
  IF members IS NOT NULL THEN
    FOREACH person IN ARRAY members LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM identity.memberships WHERE user_id = person);
      CONTINUE WHEN EXISTS (SELECT 1 FROM identity.users WHERE id = person AND lower(email) = ANY (keep));
      BEGIN
        DELETE FROM identity.users WHERE id = person;
      EXCEPTION WHEN foreign_key_violation THEN
        NULL;
      END;
    END LOOP;
  END IF;
  PERFORM set_config('app.tenant_id', '', true);
  RETURN removed;
END
$$;

ALTER FUNCTION platform.refuse_changes() SET search_path = pg_catalog, pg_temp;

-- 2. The authenticator app of a platform admin. secret_sealed: AES-256-GCM (INTEGRATIONS_KEY),
-- bound to the user. confirmed_at NULL: set up but not yet proven with a code. last_step: the
-- newest 30-second step used, so a code works only once. failed / locked_until: wrong codes.
CREATE TABLE platform.admin_totp (
  user_id uuid PRIMARY KEY REFERENCES identity.users (id) ON DELETE CASCADE,
  secret_sealed text NOT NULL,
  confirmed_at timestamptz,
  last_step bigint NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.admin_totp TO whinmkt_app;

-- A session (after the emailed code) that also passed the authenticator: /v1/platform/* needs it.
CREATE TABLE platform.session_totp (
  session_id uuid PRIMARY KEY REFERENCES identity.sessions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  verified_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON platform.session_totp TO whinmkt_app;

-- 3. The site reset: while reset_started_at is set, sign-up is closed; reset_progress says how far
-- it got (companies done / total, rows removed). Running the reset again resumes it.
ALTER TABLE platform.settings
  ADD COLUMN reset_started_at timestamptz,
  ADD COLUMN reset_by text,
  ADD COLUMN reset_progress jsonb;

-- Down Migration

ALTER TABLE platform.settings DROP COLUMN reset_progress, DROP COLUMN reset_by, DROP COLUMN reset_started_at;
DROP TABLE platform.session_totp;
DROP TABLE platform.admin_totp;
ALTER FUNCTION platform.refuse_changes() RESET search_path;
-- The functions keep their hardened search path (harmless for the earlier migration).
