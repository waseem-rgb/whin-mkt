-- Up Migration

-- M11-04 page analytics: the custom events a brand counts as conversions (with form answers). NULL:
-- the starting list (WD-137). Numbers are read from the M11-01 tables; nothing per person is added.
ALTER TABLE tracking.site_settings ADD COLUMN goal_events text[] CHECK (goal_events IS NULL OR cardinality(goal_events) <= 20);

-- M11-05 SEO checks: each run of the check for one brand (its hosted landing pages and the pages of
-- its own site, read through the crawler: a mock on this computer), the pages it read and the
-- issues found. Only the brand's latest checks are kept (WD-140).
CREATE SCHEMA seo;
GRANT USAGE ON SCHEMA seo TO whinmkt_app;

CREATE TABLE seo.checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  hosts text[] NOT NULL DEFAULT '{}' CHECK (cardinality(hosts) <= 5),
  pages integer NOT NULL DEFAULT 0 CHECK (pages >= 0),
  high integer NOT NULL DEFAULT 0 CHECK (high >= 0),
  medium integer NOT NULL DEFAULT 0 CHECK (medium >= 0),
  low integer NOT NULL DEFAULT 0 CHECK (low >= 0),
  started_by uuid,
  started_by_name text NOT NULL DEFAULT '',
  checked_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX checks_brand_idx ON seo.checks (tenant_id, brand_id, checked_at DESC);
SELECT app.enable_tenant_isolation('seo.checks');
GRANT SELECT, INSERT, DELETE ON seo.checks TO whinmkt_app;

CREATE TABLE seo.pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  check_id uuid NOT NULL REFERENCES seo.checks (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('hosted', 'site')),
  page_id uuid REFERENCES pages.pages (id),
  url text NOT NULL CHECK (length(url) <= 2000),
  status_code integer NOT NULL CHECK (status_code BETWEEN 0 AND 599),
  title text CHECK (length(title) <= 300),
  description text CHECK (length(description) <= 600),
  h1 text CHECK (length(h1) <= 300),
  h1_count integer NOT NULL DEFAULT 0,
  weight_bytes integer NOT NULL DEFAULT 0 CHECK (weight_bytes >= 0),
  load_ms integer NOT NULL DEFAULT 0 CHECK (load_ms >= 0),
  images integer NOT NULL DEFAULT 0,
  images_without_alt integer NOT NULL DEFAULT 0,
  links integer NOT NULL DEFAULT 0,
  broken_links integer NOT NULL DEFAULT 0
);
CREATE INDEX seo_pages_check_idx ON seo.pages (check_id);
SELECT app.enable_tenant_isolation('seo.pages');
GRANT SELECT, INSERT, DELETE ON seo.pages TO whinmkt_app;

CREATE TABLE seo.issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  check_id uuid NOT NULL REFERENCES seo.checks (id) ON DELETE CASCADE,
  seo_page_id uuid NOT NULL REFERENCES seo.pages (id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{2,39}$'),
  severity text NOT NULL CHECK (severity IN ('high', 'medium', 'low')),
  params jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(params) = 'object' AND length(params::text) <= 4000)
);
CREATE INDEX seo_issues_check_idx ON seo.issues (check_id);
SELECT app.enable_tenant_isolation('seo.issues');
GRANT SELECT, INSERT, DELETE ON seo.issues TO whinmkt_app;

-- Down Migration

DROP SCHEMA seo CASCADE;
ALTER TABLE tracking.site_settings DROP COLUMN goal_events;
