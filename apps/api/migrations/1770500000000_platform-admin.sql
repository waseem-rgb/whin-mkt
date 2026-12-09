-- Up Migration

-- Platform admin (hosted test site): settings for the whole site, the status of each company as the
-- platform team set it, and the platform team's own audit log. None of these tables is
-- company-owned (no tenant_id): they belong to the site, and only the /v1/platform API (platform
-- admins listed in PLATFORM_ADMIN_EMAILS) writes them. Reading across companies goes through the
-- SECURITY DEFINER functions below, so the API role keeps no cross-company table rights.
CREATE SCHEMA platform;
GRANT USAGE ON SCHEMA platform TO whinmkt_app;

-- One row. signup_open NULL = follow SIGNUP_ENABLED; true / false overrides it at run time.
CREATE TABLE platform.settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  signup_open boolean,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform.settings (id) VALUES (true);
GRANT SELECT, UPDATE ON platform.settings TO whinmkt_app;

-- A company with no row here is active. disabled: its people cannot sign in or use the API.
-- deleted: hidden as well; its data is being (or could not be) purged.
CREATE TABLE platform.company_status (
  company_id uuid PRIMARY KEY REFERENCES tenant.companies (id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('disabled', 'deleted')),
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.company_status TO whinmkt_app;

-- What the platform admins did (append-only, like the companies' own audit log). Kept when a
-- company is purged: it names the company by id and name only.
CREATE TABLE platform.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_email text NOT NULL,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
  target_type text CHECK (length(target_type) <= 40),
  target_id text CHECK (length(target_id) <= 80),
  target_label text CHECK (length(target_label) <= 300),
  details jsonb,
  client_ip text
);
CREATE INDEX audit_log_at_idx ON platform.audit_log (at DESC);
GRANT SELECT, INSERT ON platform.audit_log TO whinmkt_app;
CREATE FUNCTION platform.refuse_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The platform audit log is append-only.' USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER audit_log_is_final BEFORE UPDATE OR DELETE ON platform.audit_log
  FOR EACH ROW EXECUTE FUNCTION platform.refuse_changes();

-- Whether a person is blocked: they belong to at least one company and every one of them is
-- disabled or deleted. (Someone with no company at all is not blocked here.)
CREATE FUNCTION platform.user_blocked(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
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
CREATE FUNCTION platform.overview(since timestamptz)
RETURNS TABLE (companies bigint, disabled bigint, users bigint, recent_sign_ups bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT
    (SELECT count(*) FROM tenant.companies c WHERE NOT EXISTS (SELECT 1 FROM platform.company_status s WHERE s.company_id = c.id AND s.status = 'deleted')),
    (SELECT count(*) FROM platform.company_status WHERE status = 'disabled'),
    (SELECT count(*) FROM identity.users),
    (SELECT count(*) FROM tenant.companies c WHERE c.created_at >= since)
$$;
REVOKE ALL ON FUNCTION platform.overview(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.overview(timestamptz) TO whinmkt_app;

-- Every company with its first owner's email, its member count and its status.
CREATE FUNCTION platform.companies()
RETURNS TABLE (id uuid, display_name text, legal_name text, country text, created_at timestamptz, owner_email text, user_count bigint, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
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
CREATE FUNCTION platform.company_members(target uuid)
RETURNS TABLE (user_id uuid, name text, email text, role text, joined_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT u.id, u.name, u.email, m.role, m.created_at
  FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
  WHERE m.tenant_id = target
  ORDER BY m.created_at, u.email
$$;
REVOKE ALL ON FUNCTION platform.company_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.company_members(uuid) TO whinmkt_app;

-- Removes one company and all its data, then the people who belonged to no other company (except
-- the emails in `keep`: the platform admins). All or nothing: any problem rolls the whole purge back.
--
-- Every table outside the identity schema's sign-in tables has tenant_id (checked when this was
-- written: the only tables without it are identity.users, sessions, accounts, verifications,
-- two_factors, password_resets, pending_sign_ups, rate_limits, sign_in_failures; their foreign keys
-- point at identity.users ON DELETE CASCADE). So "every row with this tenant_id, in every base
-- table" is the whole company. Append-only triggers (audit log, consent ledger…) and foreign-key
-- order are set aside for this transaction only (session_replication_role = replica, which needs
-- the function's owner to be a superuser: the migration login); afterwards the function checks
-- that no row of the company is left anywhere.
CREATE FUNCTION platform.purge_company(target uuid, keep text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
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
REVOKE ALL ON FUNCTION platform.purge_company(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.purge_company(uuid, text[]) TO whinmkt_app;

-- Down Migration

DROP SCHEMA platform CASCADE;
