-- Up Migration

-- M08-02 landing pages (blocks, versions, hosting on the app's own path and on custom domains),
-- M08-03 pop-ups (rules, frequency caps, A/B) and the brand's first-party site script. Public
-- addresses for library pictures (published pages, and sent emails since this story).

CREATE SCHEMA pages;
GRANT USAGE ON SCHEMA pages TO whinmkt_app;

-- ------------------------------------------------------------------ sites
-- One per brand (made when the brand's first page, pop-up or domain is made). `slug` is the brand's
-- part of the default address (/p/<slug>/<page>); `site_key` names the brand's site script
-- (/t/<site_key>.js). Both are public and only name the brand.
CREATE TABLE pages.sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id) UNIQUE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  site_key text NOT NULL UNIQUE CHECK (site_key ~ '^st_[A-Za-z0-9_-]{16,40}$'),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('pages.sites');
-- Public pages have no session: they name the slug or the site key (set only there) to find the company.
CREATE POLICY sites_public_lookup ON pages.sites FOR SELECT
  USING (slug = nullif(current_setting('app.site_slug', true), '') OR site_key = nullif(current_setting('app.site_key', true), ''));
GRANT SELECT, INSERT ON pages.sites TO whinmkt_app;

-- ------------------------------------------------------------------ pages
-- `draft` is what the builder edits; the public address shows `live_version` (pages.versions) while
-- the page is published. Unpublishing keeps the versions; publishing again makes a new one.
CREATE TABLE pages.pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,58}[a-z0-9])?$'),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  -- What a form on the page names when an answer comes in (the lead's source is "landing page").
  public_key text NOT NULL UNIQUE CHECK (public_key ~ '^lp_[A-Za-z0-9_-]{16,40}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished', 'archived')),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object' AND length(draft::text) <= 200000),
  draft_changed boolean NOT NULL DEFAULT true,
  live_version integer,
  latest_version integer NOT NULL DEFAULT 0,
  template text,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'published' OR live_version IS NOT NULL)
);
CREATE UNIQUE INDEX pages_slug_unique ON pages.pages (site_id, slug) WHERE status <> 'archived';
CREATE INDEX pages_brand_idx ON pages.pages (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('pages.pages');
GRANT SELECT, INSERT, UPDATE ON pages.pages TO whinmkt_app;

-- Every published version, never changed afterwards: the document and the HTML it was rendered to
-- (with the brand kit of that moment) and the Content-Security-Policy that goes with that HTML.
CREATE TABLE pages.versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  page_id uuid NOT NULL REFERENCES pages.pages (id),
  version integer NOT NULL CHECK (version >= 1),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object' AND length(document::text) <= 200000),
  html text NOT NULL CHECK (length(html) <= 2000000),
  csp text NOT NULL CHECK (length(csp) <= 4000),
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  restored_from integer,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid,
  published_by_name text NOT NULL DEFAULT '',
  UNIQUE (page_id, version)
);
SELECT app.enable_tenant_isolation('pages.versions');
GRANT SELECT, INSERT ON pages.versions TO whinmkt_app;

-- Views (served pages) and conversions (form answers sent from the page), per page and day.
CREATE TABLE pages.page_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  page_id uuid NOT NULL REFERENCES pages.pages (id),
  day date NOT NULL,
  views integer NOT NULL DEFAULT 0 CHECK (views >= 0),
  conversions integer NOT NULL DEFAULT 0 CHECK (conversions >= 0),
  PRIMARY KEY (page_id, day)
);
SELECT app.enable_tenant_isolation('pages.page_stats');
GRANT SELECT, INSERT, UPDATE ON pages.page_stats TO whinmkt_app;

-- Page views the site script reports from the brand's other sites (no visitor id is ever kept).
CREATE TABLE pages.site_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  day date NOT NULL,
  views integer NOT NULL DEFAULT 0 CHECK (views >= 0),
  PRIMARY KEY (site_id, day)
);
SELECT app.enable_tenant_isolation('pages.site_stats');
GRANT SELECT, INSERT, UPDATE ON pages.site_stats TO whinmkt_app;

-- ------------------------------------------------------------------ custom domains
-- A brand's own domain or subdomain. Verified by a TXT record (and the CNAME pointing at us); then a
-- certificate is asked for through the certificate issuer (a mock on this computer). A verified
-- domain serves its home page at "/" and the brand's other published pages at "/<slug>".
CREATE TABLE pages.domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  domain text NOT NULL UNIQUE CHECK (domain = lower(domain) AND length(domain) BETWEEN 4 AND 253),
  home_page_id uuid REFERENCES pages.pages (id),
  verify_token text NOT NULL CHECK (verify_token ~ '^[A-Za-z0-9_-]{16,64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'failed')),
  records jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(records) = 'array'),
  ssl_status text NOT NULL DEFAULT 'none' CHECK (ssl_status IN ('none', 'pending', 'issued', 'failed')),
  ssl_issuer text CHECK (length(ssl_issuer) <= 40),
  ssl_reason text CHECK (length(ssl_reason) <= 300),
  ssl_expires_at timestamptz,
  last_checked_at timestamptz,
  verified_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('pages.domains');
CREATE POLICY domains_public_lookup ON pages.domains FOR SELECT
  USING (status = 'verified' AND domain = nullif(current_setting('app.site_host', true), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON pages.domains TO whinmkt_app;

-- ------------------------------------------------------------------ pop-ups
-- A pop-up of one brand: one or two variants of content (A/B), when it shows (time, scroll, exit
-- intent, page address rules), how often (frequency caps), its dates and on/off. `rendered` keeps
-- each variant's HTML and policy as last saved (the pop-up frame serves it).
CREATE TABLE pages.popups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  status text NOT NULL DEFAULT 'off' CHECK (status IN ('off', 'on', 'archived')),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND length(definition::text) <= 120000),
  rendered jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(rendered) = 'object'),
  winner text CHECK (winner IN ('a', 'b')),
  winner_by_name text,
  winner_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX popups_site_idx ON pages.popups (tenant_id, site_id);
SELECT app.enable_tenant_isolation('pages.popups');
GRANT SELECT, INSERT, UPDATE ON pages.popups TO whinmkt_app;

CREATE TABLE pages.popup_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  popup_id uuid NOT NULL REFERENCES pages.popups (id),
  variant text NOT NULL CHECK (variant IN ('a', 'b')),
  day date NOT NULL,
  views integer NOT NULL DEFAULT 0 CHECK (views >= 0),
  conversions integer NOT NULL DEFAULT 0 CHECK (conversions >= 0),
  PRIMARY KEY (popup_id, variant, day)
);
SELECT app.enable_tenant_isolation('pages.popup_stats');
GRANT SELECT, INSERT, UPDATE ON pages.popup_stats TO whinmkt_app;

-- The pop-up frame and the site script's hits name a pop-up by its id only (no session): this finds
-- its company while it is on, and nothing else.
CREATE FUNCTION pages.popup_tenant(popup uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pages AS $$
  SELECT tenant_id FROM pages.popups WHERE id = popup AND status = 'on'
$$;
REVOKE ALL ON FUNCTION pages.popup_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pages.popup_tenant(uuid) TO whinmkt_app;

-- ------------------------------------------------------------------ public picture addresses
-- An unguessable address for a library picture (one per asset and rendition), made when a page is
-- published or an email is sent with it. It serves only that rendition, only while the asset exists.
CREATE TABLE content.public_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  asset_id uuid NOT NULL REFERENCES content.assets (id) ON DELETE CASCADE,
  variant text NOT NULL CHECK (variant ~ '^[a-z_]{1,20}$'),
  token text NOT NULL UNIQUE CHECK (token ~ '^pa_[A-Za-z0-9_-]{24,48}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, variant)
);
SELECT app.enable_tenant_isolation('content.public_assets');
CREATE POLICY public_assets_token_lookup ON content.public_assets FOR SELECT
  USING (token = nullif(current_setting('app.asset_token', true), ''));
GRANT SELECT, INSERT ON content.public_assets TO whinmkt_app;

-- Down Migration

DROP TABLE content.public_assets;
DROP SCHEMA pages CASCADE;
