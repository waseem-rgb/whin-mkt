-- Up Migration

-- M12-01 connected social accounts (Facebook, Instagram, LinkedIn, X, YouTube) per brand, their
-- tokens sealed at rest (AES-256-GCM, integrations/secret-box.ts), who may post to each, and the
-- OAuth states of a connection in progress. M12-02 social posts: written once, a version per
-- account (network), approved in the Inbox, then published by the social publisher with retries.
-- Every table is per company (RLS).

CREATE SCHEMA social;
GRANT USAGE ON SCHEMA social TO whinmkt_app;

-- ------------------------------------------------------------------ accounts
CREATE TABLE social.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  network text NOT NULL CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube')),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
  handle text NOT NULL CHECK (length(handle) BETWEEN 1 AND 100),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  -- The account's main language (for the brand checks of its posts and the preview direction).
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs_reconnect', 'disconnected')),
  status_reason text CHECK (status_reason IN ('token_expired', 'refresh_refused', 'publish_refused')),
  access_token_sealed text,
  refresh_token_sealed text,
  token_expires_at timestamptz,
  scopes text[] NOT NULL DEFAULT '{}',
  -- 'all': everyone whose role may post (sends:send) and who sees the brand; 'listed': only account_posters.
  post_access text NOT NULL DEFAULT 'all' CHECK (post_access IN ('all', 'listed')),
  expiry_request_id uuid,
  reconnect_request_id uuid,
  last_refreshed_at timestamptz,
  connected_by uuid,
  connected_by_name text NOT NULL DEFAULT '',
  connected_at timestamptz NOT NULL DEFAULT now(),
  disconnected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  CHECK (status = 'disconnected' OR access_token_sealed IS NOT NULL)
);
CREATE UNIQUE INDEX accounts_live_idx ON social.accounts (tenant_id, network, external_id) WHERE status <> 'disconnected';
CREATE INDEX accounts_brand_idx ON social.accounts (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('social.accounts');
GRANT SELECT, INSERT, UPDATE ON social.accounts TO whinmkt_app;

-- Who may post to an account whose post_access is 'listed'.
CREATE TABLE social.account_posters (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES social.accounts (id),
  user_id uuid NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
SELECT app.enable_tenant_isolation('social.account_posters');
GRANT SELECT, INSERT, DELETE ON social.account_posters TO whinmkt_app;

-- A connection in progress: only the hash of the state is kept; it works once, for 15 minutes,
-- for the person who started it.
CREATE TABLE social.oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  network text NOT NULL CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube')),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  reconnect_account_id uuid REFERENCES social.accounts (id),
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('social.oauth_states');
GRANT SELECT, INSERT, UPDATE, DELETE ON social.oauth_states TO whinmkt_app;

-- ------------------------------------------------------------------ posts
CREATE TABLE social.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  base_text text NOT NULL DEFAULT '' CHECK (length(base_text) <= 63206),
  link_url text CHECK (length(link_url) <= 2000),
  -- The link may be outside the brand's domains ("use anyway", audited with the short link).
  link_other_domain_ok boolean NOT NULL DEFAULT false,
  asset_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(asset_ids) <= 10),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'rejected', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  scheduled_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  warnings jsonb NOT NULL DEFAULT '[]',
  inbox_request_id uuid,
  submitted_by uuid,
  submitted_by_name text,
  submitted_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_reason text,
  published_at timestamptz,
  removed_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX posts_brand_time_idx ON social.posts (tenant_id, brand_id, scheduled_at);
CREATE INDEX posts_campaign_idx ON social.posts (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX posts_due_idx ON social.posts (scheduled_at) WHERE status IN ('scheduled', 'publishing');
SELECT app.enable_tenant_isolation('social.posts');
GRANT SELECT, INSERT, UPDATE ON social.posts TO whinmkt_app;

-- One per account the post goes to: its own text, title (YouTube) and media; the short link made for
-- it (tracking.links, UTM source = the network); what publishing did.
CREATE TABLE social.post_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  post_id uuid NOT NULL REFERENCES social.posts (id),
  account_id uuid NOT NULL REFERENCES social.accounts (id),
  network text NOT NULL CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube')),
  -- null: the post's own text / media.
  text text CHECK (length(text) <= 63206),
  title text CHECK (length(title) <= 200),
  asset_ids uuid[] CHECK (cardinality(asset_ids) <= 10),
  link_id uuid REFERENCES tracking.links (id),
  short_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  last_error text CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'interrupted')),
  external_id text,
  external_url text,
  published_at timestamptz,
  reach integer CHECK (reach >= 0),
  engagement integer CHECK (engagement >= 0),
  failure_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (post_id, account_id)
);
CREATE INDEX post_targets_account_idx ON social.post_targets (tenant_id, account_id, published_at);
SELECT app.enable_tenant_isolation('social.post_targets');
GRANT SELECT, INSERT, UPDATE, DELETE ON social.post_targets TO whinmkt_app;

-- A post's media count as "Used in" for the asset library (so a used asset is not deleted).
ALTER TABLE content.asset_usages DROP CONSTRAINT asset_usages_used_by_type_check;
ALTER TABLE content.asset_usages ADD CONSTRAINT asset_usages_used_by_type_check CHECK (used_by_type IN ('brand_kit', 'campaign', 'template', 'social_post'));

-- The background jobs run for every company with social work (no company is open then).
CREATE FUNCTION social.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, social AS $$
  SELECT DISTINCT tenant_id FROM social.posts WHERE status IN ('scheduled', 'publishing') AND scheduled_at <= at AND removed_at IS NULL
  UNION
  SELECT DISTINCT tenant_id FROM social.accounts WHERE status = 'connected'
$$;
REVOKE ALL ON FUNCTION social.companies_with_work(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION social.companies_with_work(timestamptz) TO whinmkt_app;

-- Down Migration

DROP FUNCTION social.companies_with_work(timestamptz);
DELETE FROM content.asset_usages WHERE used_by_type = 'social_post';
ALTER TABLE content.asset_usages DROP CONSTRAINT asset_usages_used_by_type_check;
ALTER TABLE content.asset_usages ADD CONSTRAINT asset_usages_used_by_type_check CHECK (used_by_type IN ('brand_kit', 'campaign', 'template'));
DROP SCHEMA social CASCADE;
