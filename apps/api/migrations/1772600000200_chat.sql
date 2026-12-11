-- Up Migration

-- M22-08: Slack and Teams. A chat user is linked to one WHIN-MKT person per connection with a
-- one-time code the person makes in the app (kept only as its SHA-256, for 10 minutes, once).
-- Approvals from chat act as that person, under the Inbox's own rules; nobody else.

CREATE TABLE integrations.chat_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id) ON DELETE CASCADE,
  -- Slack's user id (U…) or Teams' user id (29:…): not secret, never a name or an email.
  chat_user_id text NOT NULL CHECK (chat_user_id ~ '^[A-Za-z0-9:_.-]{1,120}$'),
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, chat_user_id),
  UNIQUE (connection_id, user_id)
);
SELECT app.enable_tenant_isolation('integrations.chat_links');
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.chat_links TO whinmkt_app;

CREATE TABLE integrations.chat_link_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  connection_id uuid NOT NULL REFERENCES integrations.hub_connections (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_link_codes_user_idx ON integrations.chat_link_codes (connection_id, user_id);
SELECT app.enable_tenant_isolation('integrations.chat_link_codes');
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.chat_link_codes TO whinmkt_app;

-- The alerts loop: companies with a connected Slack or Teams that has a channel for alerts.
CREATE FUNCTION integrations.hub_chat_companies() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integrations AS $$
  SELECT DISTINCT tenant_id FROM integrations.hub_connections
   WHERE provider IN ('slack', 'teams') AND status = 'connected' AND coalesce(settings->>'channel', '') <> ''
$$;
REVOKE ALL ON FUNCTION integrations.hub_chat_companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integrations.hub_chat_companies() TO whinmkt_app;

-- Down Migration
DROP FUNCTION integrations.hub_chat_companies();
DROP TABLE integrations.chat_link_codes;
DROP TABLE integrations.chat_links;
