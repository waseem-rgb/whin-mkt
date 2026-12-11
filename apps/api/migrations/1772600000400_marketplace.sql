-- Up Migration

-- M22-10: partner apps installed from the marketplace. Installing makes a scoped API key for the
-- app (M22-09) after the installer consents to its scopes; uninstalling revokes that key.

CREATE TABLE integrations.marketplace_installs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  app_id text NOT NULL CHECK (app_id ~ '^[a-z][a-z0-9_]{1,39}$'),
  api_key_id uuid NOT NULL REFERENCES integrations.api_keys (id),
  -- The scopes the installer consented to (the app's declared scopes then).
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 5),
  installed_by uuid NOT NULL,
  installed_by_name text NOT NULL CHECK (length(installed_by_name) BETWEEN 1 AND 200),
  installed_at timestamptz NOT NULL DEFAULT now(),
  uninstalled_at timestamptz,
  uninstalled_by_name text CHECK (length(uninstalled_by_name) <= 200)
);
-- One active install per app and company.
CREATE UNIQUE INDEX marketplace_installs_active_idx ON integrations.marketplace_installs (tenant_id, app_id) WHERE uninstalled_at IS NULL;
SELECT app.enable_tenant_isolation('integrations.marketplace_installs');
GRANT SELECT, INSERT, UPDATE ON integrations.marketplace_installs TO whinmkt_app;

-- Down Migration
DROP TABLE integrations.marketplace_installs;
