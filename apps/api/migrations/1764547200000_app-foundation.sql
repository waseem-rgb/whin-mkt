-- Up Migration

-- M00-02: shared building blocks for company (tenant) separation, as in WHIN-Finance.
-- Every company-owned table has tenant_id and calls app.enable_tenant_isolation() in its migration.

-- The API logs in as whinmkt_app. NOINHERIT: it has no table rights of its own; each module's
-- migration grants what it needs. Roles belong to the whole PostgreSQL server, so create it once.
-- The password is set by `pnpm db:migrate` from DATABASE_APP_URL, never in this file.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'whinmkt_app') THEN
    CREATE ROLE whinmkt_app LOGIN NOINHERIT;
  END IF;
END
$$;

CREATE SCHEMA app;
GRANT USAGE ON SCHEMA app TO whinmkt_app;

-- The company the current transaction works for, set by the API with
-- set_config('app.tenant_id', ..., true). Fails when no company is set.
CREATE FUNCTION app.current_tenant_id() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE
  tenant text := current_setting('app.tenant_id', true);
BEGIN
  IF tenant IS NULL OR tenant = '' THEN
    RAISE EXCEPTION 'No tenant context: company data can only be used inside a tenant'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN tenant::uuid;
END
$$;

-- Turns on tenant separation for a company-owned table (one with a tenant_id column):
-- rows of other companies are invisible, cannot be changed, and cannot be created.
CREATE FUNCTION app.enable_tenant_isolation(target regclass) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ALTER COLUMN tenant_id SET DEFAULT app.current_tenant_id()', target);
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s '
    'USING (tenant_id = app.current_tenant_id()) '
    'WITH CHECK (tenant_id = app.current_tenant_id())',
    target
  );
END
$$;

REVOKE ALL ON FUNCTION app.current_tenant_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO whinmkt_app;
REVOKE ALL ON FUNCTION app.enable_tenant_isolation(regclass) FROM PUBLIC;

-- Down Migration

-- The whinmkt_app role is shared by every database on the server, so it is kept.
DROP SCHEMA app CASCADE;
