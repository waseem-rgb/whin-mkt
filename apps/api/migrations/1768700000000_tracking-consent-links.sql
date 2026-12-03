-- Up Migration

-- M11-01 website tracking (the brand's site script reports page views, custom events, sessions and
-- visitors; known visitors only from our own signed links or a form, with consent), M11-02 the
-- cookie consent banner (proof of each choice; synced to the contact's consent ledger), M11-03 the
-- UTM rules, short links (/l/<code>) and their clicks. Every table is per company (RLS).

CREATE SCHEMA tracking;
GRANT USAGE ON SCHEMA tracking TO whinmkt_app;

-- ------------------------------------------------------------------ site settings
-- One per brand site (pages.sites): the domains allowed to send hits, when the script was last seen
-- and the last "Check install".
CREATE TABLE tracking.site_settings (
  site_id uuid PRIMARY KEY REFERENCES pages.sites (id),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  allowed_domains text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_domains) <= 20),
  last_seen_at timestamptz,
  last_seen_host text,
  checked_at timestamptz,
  check_result text CHECK (check_result IN ('found', 'not_found', 'no_domain')),
  checked_host text,
  sample boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
SELECT app.enable_tenant_isolation('tracking.site_settings');
GRANT SELECT, INSERT, UPDATE ON tracking.site_settings TO whinmkt_app;

-- ------------------------------------------------------------------ visitors (with consent only)
-- A browser that gave analytics consent: its first-party id is kept only as a keyed hash. Linked to
-- a contact only after our own signed link (email / WhatsApp / SMS click) or a form answer, and only
-- with marketing consent. `identified_ref` is the click or form answer used (each works once).
CREATE TABLE tracking.visitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  visitor_hash text NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  identified_via text CHECK (identified_via IN ('email_click', 'whatsapp_click', 'sms_click', 'form')),
  identified_ref text,
  identified_at timestamptz,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (site_id, visitor_hash)
);
CREATE UNIQUE INDEX visitors_identified_ref_idx ON tracking.visitors (tenant_id, identified_ref) WHERE identified_ref IS NOT NULL;
CREATE INDEX visitors_contact_idx ON tracking.visitors (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('tracking.visitors');
GRANT SELECT, INSERT, UPDATE, DELETE ON tracking.visitors TO whinmkt_app;

-- ------------------------------------------------------------------ events (with consent only)
-- Page views and custom events of a consenting visitor: the path (no query), the referring host,
-- the UTM tags, the short link that brought them. Deleted after the pack's retention days.
CREATE TABLE tracking.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  visitor_id uuid NOT NULL REFERENCES tracking.visitors (id) ON DELETE CASCADE,
  session_hash text CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('page_view', 'event')),
  name text CHECK (name ~ '^[a-z][a-z0-9_]{0,39}$'),
  path text NOT NULL CHECK (length(path) BETWEEN 1 AND 300),
  referrer_host text CHECK (length(referrer_host) <= 253),
  utm jsonb NOT NULL DEFAULT '{}',
  campaign_id uuid,
  link_id uuid,
  props jsonb NOT NULL DEFAULT '{}',
  on_timeline boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX events_site_time_idx ON tracking.events (tenant_id, site_id, occurred_at);
CREATE INDEX events_visitor_idx ON tracking.events (visitor_id, occurred_at);
SELECT app.enable_tenant_isolation('tracking.events');
GRANT SELECT, INSERT, UPDATE, DELETE ON tracking.events TO whinmkt_app;

-- ------------------------------------------------------------------ daily numbers (no visitor)
-- Counted for every hit (with or without consent): numbers per site and day, nothing per person.
-- `entries` are views that came from another site or none (a session count with no id).
CREATE TABLE tracking.daily_stats (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  day date NOT NULL,
  views integer NOT NULL DEFAULT 0 CHECK (views >= 0),
  entries integer NOT NULL DEFAULT 0 CHECK (entries >= 0),
  consented_views integer NOT NULL DEFAULT 0 CHECK (consented_views >= 0),
  sessions integer NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  new_visitors integer NOT NULL DEFAULT 0 CHECK (new_visitors >= 0),
  events integer NOT NULL DEFAULT 0 CHECK (events >= 0),
  bots integer NOT NULL DEFAULT 0 CHECK (bots >= 0),
  blocked integer NOT NULL DEFAULT 0 CHECK (blocked >= 0),
  PRIMARY KEY (site_id, day)
);
SELECT app.enable_tenant_isolation('tracking.daily_stats');
GRANT SELECT, INSERT, UPDATE ON tracking.daily_stats TO whinmkt_app;

-- ------------------------------------------------------------------ the consent banner
-- One per brand. `version` goes up when its words or categories change: visitors are asked again.
CREATE TABLE tracking.banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL UNIQUE REFERENCES tenant.brands (id),
  status text NOT NULL DEFAULT 'off' CHECK (status IN ('on', 'off')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  languages text[] NOT NULL CHECK (cardinality(languages) BETWEEN 1 AND 3 AND languages <@ ARRAY['en', 'ar', 'hi']),
  default_language text NOT NULL CHECK (default_language IN ('en', 'ar', 'hi')),
  texts jsonb NOT NULL,
  policy_url text CHECK (length(policy_url) <= 500),
  position text NOT NULL DEFAULT 'bottom' CHECK (position IN ('bottom', 'center')),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
SELECT app.enable_tenant_isolation('tracking.banners');
GRANT SELECT, INSERT, UPDATE ON tracking.banners TO whinmkt_app;

-- Proof of each choice made on the banner: the browser's own random consent reference, the banner
-- version, the time, the choices and a hash over them. No address or device is kept.
CREATE TABLE tracking.consent_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  site_id uuid NOT NULL REFERENCES pages.sites (id),
  banner_id uuid NOT NULL REFERENCES tracking.banners (id),
  banner_version integer NOT NULL,
  consent_ref text NOT NULL CHECK (consent_ref ~ '^[A-Za-z0-9_-]{16,40}$'),
  action text NOT NULL CHECK (action IN ('accept_all', 'reject_all', 'custom', 'withdraw')),
  analytics boolean NOT NULL,
  marketing boolean NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'ar', 'hi')),
  proof_hash text NOT NULL CHECK (proof_hash ~ '^[0-9a-f]{64}$'),
  visitor_id uuid REFERENCES tracking.visitors (id) ON DELETE SET NULL,
  contact_id uuid REFERENCES contacts.contacts (id),
  given_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX consent_proofs_site_idx ON tracking.consent_proofs (tenant_id, site_id, given_at);
CREATE INDEX consent_proofs_visitor_idx ON tracking.consent_proofs (visitor_id, given_at) WHERE visitor_id IS NOT NULL;
SELECT app.enable_tenant_isolation('tracking.consent_proofs');
GRANT SELECT, INSERT, UPDATE, DELETE ON tracking.consent_proofs TO whinmkt_app;

-- ------------------------------------------------------------------ UTM rules and short links
-- The company's UTM naming rules: allowed sources and mediums (lower case) and the word separator.
CREATE TABLE tracking.utm_rules (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  sources text[] NOT NULL CHECK (cardinality(sources) BETWEEN 1 AND 50),
  mediums text[] NOT NULL CHECK (cardinality(mediums) BETWEEN 1 AND 50),
  separator text NOT NULL DEFAULT '-' CHECK (separator IN ('-', '_')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
SELECT app.enable_tenant_isolation('tracking.utm_rules');
GRANT SELECT, INSERT, UPDATE ON tracking.utm_rules TO whinmkt_app;

-- A short link on this app's own path (/l/<code>): where it goes (http(s) only), its UTM tags, the
-- campaign / activity it belongs to, an end date. `domain_check` says whether the address is on the
-- brand's own or allowed domains ('brand') or elsewhere ('other', saved with a warning and audited).
CREATE TABLE tracking.links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  activity_id uuid REFERENCES campaigns.activities (id),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9]{7}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  destination text NOT NULL CHECK (length(destination) <= 2000 AND destination ~ '^https?://'),
  utm jsonb NOT NULL,
  target_url text NOT NULL CHECK (length(target_url) <= 2600 AND target_url ~ '^https?://'),
  domain_check text NOT NULL CHECK (domain_check IN ('brand', 'other')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  expires_at timestamptz,
  clicks integer NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  last_clicked_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE INDEX links_campaign_idx ON tracking.links (tenant_id, campaign_id);
CREATE INDEX links_brand_idx ON tracking.links (tenant_id, brand_id, created_at DESC);
SELECT app.enable_tenant_isolation('tracking.links');
-- A short link has no session: the code (set only there) finds its company.
CREATE POLICY links_public_lookup ON tracking.links FOR SELECT
  USING (code = nullif(current_setting('app.link_code', true), ''));
GRANT SELECT, INSERT, UPDATE ON tracking.links TO whinmkt_app;

-- One row per counted click (bots are counted apart and not here); deleted after the retention days.
CREATE TABLE tracking.link_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  link_id uuid NOT NULL REFERENCES tracking.links (id),
  clicked_at timestamptz NOT NULL DEFAULT now(),
  referrer_host text CHECK (length(referrer_host) <= 253),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX link_clicks_link_idx ON tracking.link_clicks (link_id, clicked_at);
SELECT app.enable_tenant_isolation('tracking.link_clicks');
GRANT SELECT, INSERT, DELETE ON tracking.link_clicks TO whinmkt_app;

-- The companies with tracking data (for the retention job, which works company by company).
CREATE FUNCTION tracking.companies_with_data() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tracking AS $$
  SELECT tenant_id FROM tracking.visitors UNION SELECT tenant_id FROM tracking.link_clicks UNION SELECT tenant_id FROM tracking.consent_proofs
$$;
REVOKE ALL ON FUNCTION tracking.companies_with_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tracking.companies_with_data() TO whinmkt_app;

-- ------------------------------------------------------------------ the consent ledger
-- M11-02: a known visitor's banner choices are kept in their consent ledger as two purposes of their
-- own (site analytics, site marketing), recorded by the cookie banner.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling', 'push', 'site_analytics', 'site_marketing'));
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook', 'ad_lead_form', 'lead_site', 'cookie_banner'));

-- Down Migration

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook', 'ad_lead_form', 'lead_site')) NOT VALID;
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_purpose_check CHECK (purpose IN ('email', 'whatsapp', 'sms', 'calls', 'profiling', 'push')) NOT VALID;
DROP FUNCTION tracking.companies_with_data();
DROP SCHEMA tracking CASCADE;
