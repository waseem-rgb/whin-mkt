-- Up Migration

-- M13-01 ad accounts (Google Ads, Meta, LinkedIn) per brand: connected through each platform's OAuth
-- (here only the local mock, WD-170), the person picks the ad accounts the login can see, tokens are
-- sealed at rest (integrations/secret-box.ts). A daily sync (company time) reads the accounts'
-- campaigns and their daily spend and results; an ad campaign is mapped to a WHIN campaign, and its
-- spend lands in spend.entries (source "ads sync") so budgets, ROI and attribution use it.
-- M13-02 ad audiences: a segment sent to an ad account as hashed identifiers (consent-checked per the
-- country pack), refreshed every day, look-alikes where the platform has them, and members removed
-- from the platform when their consent is withdrawn or they are erased. Every table is per company.

CREATE SCHEMA ads;
GRANT USAGE ON SCHEMA ads TO whinmkt_app;

-- ------------------------------------------------------------------ accounts
CREATE TABLE ads.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  platform text NOT NULL CHECK (platform IN ('google', 'meta', 'linkedin')),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live')),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs_reconnect', 'disconnected')),
  status_reason text CHECK (status_reason IN ('token_expired', 'refresh_refused', 'access_revoked')),
  access_token_sealed text,
  refresh_token_sealed text,
  token_expires_at timestamptz,
  scopes text[] NOT NULL DEFAULT '{}',
  -- The last sync: never, ok, or failed with a code (shown on the screen and in the Inbox).
  sync_status text NOT NULL DEFAULT 'never' CHECK (sync_status IN ('never', 'ok', 'failed')),
  sync_error text CHECK (sync_error ~ '^[a-z_]{1,64}$'),
  sync_warnings text[] NOT NULL DEFAULT '{}',
  last_sync_at timestamptz,
  last_sync_day date,
  error_request_id uuid,
  expiry_request_id uuid,
  connected_by uuid,
  connected_by_name text NOT NULL DEFAULT '',
  connected_at timestamptz NOT NULL DEFAULT now(),
  disconnected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  CHECK (status = 'disconnected' OR access_token_sealed IS NOT NULL)
);
CREATE UNIQUE INDEX ads_accounts_live_idx ON ads.accounts (tenant_id, platform, external_id) WHERE status <> 'disconnected';
CREATE INDEX ads_accounts_brand_idx ON ads.accounts (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('ads.accounts');
GRANT SELECT, INSERT, UPDATE ON ads.accounts TO whinmkt_app;

-- A connection in progress: only the hash of the state; once, 15 minutes, for its person.
CREATE TABLE ads.oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  platform text NOT NULL CHECK (platform IN ('google', 'meta', 'linkedin')),
  reconnect_account_id uuid REFERENCES ads.accounts (id),
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ads.oauth_states');
GRANT SELECT, INSERT, UPDATE, DELETE ON ads.oauth_states TO whinmkt_app;

-- The platform's answer, waiting for the account picker: the login's tokens (sealed) and the ad
-- accounts it can see. Usable once, by its person, for 30 minutes; deleted once used or old.
CREATE TABLE ads.grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  platform text NOT NULL CHECK (platform IN ('google', 'meta', 'linkedin')),
  access_token_sealed text NOT NULL,
  refresh_token_sealed text,
  token_expires_at timestamptz NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  -- [{ externalId, name, currency }] — no personal data.
  choices jsonb NOT NULL DEFAULT '[]',
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ads.grants');
-- UPDATE only so pick() can lock the row (SELECT … FOR UPDATE); rows are never changed.
GRANT SELECT, INSERT, UPDATE, DELETE ON ads.grants TO whinmkt_app;

-- ------------------------------------------------------------------ campaigns and their days
CREATE TABLE ads.campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES ads.accounts (id),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  objective text NOT NULL DEFAULT '' CHECK (length(objective) <= 60),
  platform_status text NOT NULL DEFAULT 'active' CHECK (platform_status IN ('active', 'paused', 'removed')),
  result_type text NOT NULL DEFAULT 'conversions' CHECK (result_type IN ('leads', 'conversions', 'clicks')),
  -- The WHIN campaign it is mapped to (its spend is charged there).
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  mapped_by uuid,
  mapped_by_name text,
  mapped_at timestamptz,
  sync_error text CHECK (sync_error ~ '^[a-z_]{1,64}$'),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (account_id, external_id)
);
CREATE INDEX ads_campaigns_mapped_idx ON ads.campaigns (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
SELECT app.enable_tenant_isolation('ads.campaigns');
GRANT SELECT, INSERT, UPDATE ON ads.campaigns TO whinmkt_app;

-- One row per ad campaign and day (the account's currency): restated days are overwritten.
CREATE TABLE ads.campaign_days (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  ad_campaign_id uuid NOT NULL REFERENCES ads.campaigns (id),
  day date NOT NULL,
  spend numeric(18, 4) NOT NULL CHECK (spend >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  impressions integer NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks integer NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  results integer NOT NULL DEFAULT 0 CHECK (results >= 0),
  synced_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  PRIMARY KEY (ad_campaign_id, day)
);
SELECT app.enable_tenant_isolation('ads.campaign_days');
GRANT SELECT, INSERT, UPDATE ON ads.campaign_days TO whinmkt_app;

-- Every sync: when, what it did, and its error (a code, never a token or a platform message).
CREATE TABLE ads.sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES ads.accounts (id),
  trigger text NOT NULL CHECK (trigger IN ('daily', 'manual', 'connect')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL CHECK (status IN ('ok', 'failed')),
  error text CHECK (error ~ '^[a-z_]{1,64}$'),
  from_day date,
  to_day date,
  campaigns integer NOT NULL DEFAULT 0,
  days integer NOT NULL DEFAULT 0,
  spend_posted integer NOT NULL DEFAULT 0,
  not_posted integer NOT NULL DEFAULT 0,
  warnings text[] NOT NULL DEFAULT '{}',
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_sync_runs_idx ON ads.sync_runs (tenant_id, account_id, started_at DESC);
SELECT app.enable_tenant_isolation('ads.sync_runs');
GRANT SELECT, INSERT, UPDATE, DELETE ON ads.sync_runs TO whinmkt_app;

-- Synced spend is a built-in spend entry (actual, channel ads) of the mapped campaign — one per ad
-- campaign and day, kept in step with restatements. People cannot edit or remove it (the platform
-- is its source); hand-entered or imported entries are never touched (WD-172 avoids counting twice).
ALTER TABLE spend.entries ADD COLUMN ads_campaign_id uuid REFERENCES ads.campaigns (id);
ALTER TABLE spend.entries ADD COLUMN ads_day date;
ALTER TABLE spend.entries ADD CONSTRAINT entries_ads_day_check CHECK ((ads_campaign_id IS NULL) = (ads_day IS NULL));
CREATE UNIQUE INDEX entries_ads_idx ON spend.entries (tenant_id, ads_campaign_id, ads_day) WHERE ads_campaign_id IS NOT NULL;

-- ------------------------------------------------------------------ audiences
CREATE TABLE ads.audiences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES ads.accounts (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('customer_list', 'lookalike')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  segment_id uuid REFERENCES segments.segments (id),
  source_audience_id uuid REFERENCES ads.audiences (id),
  CHECK ((kind = 'customer_list' AND segment_id IS NOT NULL AND source_audience_id IS NULL) OR (kind = 'lookalike' AND segment_id IS NULL AND source_audience_id IS NOT NULL)),
  -- Look-alike: the country and size (percent of that country's people) asked for.
  lookalike_country char(2) CHECK (lookalike_country ~ '^[A-Z]{2}$'),
  lookalike_percent smallint CHECK (lookalike_percent BETWEEN 1 AND 10),
  platform_audience_id text CHECK (length(platform_audience_id) <= 100),
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'failed', 'removed')),
  auto_refresh boolean NOT NULL DEFAULT true,
  members integer NOT NULL DEFAULT 0,
  excluded_no_consent integer NOT NULL DEFAULT 0,
  excluded_no_identifier integer NOT NULL DEFAULT 0,
  pending_removals integer NOT NULL DEFAULT 0,
  platform_size integer,
  last_error text CHECK (last_error ~ '^[a-z_]{1,64}$'),
  last_refreshed_at timestamptz,
  last_refresh_day date,
  removed_at timestamptz,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_audiences_account_idx ON ads.audiences (tenant_id, account_id);
SELECT app.enable_tenant_isolation('ads.audiences');
GRANT SELECT, INSERT, UPDATE ON ads.audiences TO whinmkt_app;

-- Who was sent: the SHA-256 hashes the platform holds (needed to remove the person again; never the
-- plain email or phone). `recheck` is set when the person's consent changes or they are erased;
-- the minute job then removes whoever no longer qualifies. A row is deleted once the platform
-- removed the person.
CREATE TABLE ads.audience_members (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  audience_id uuid NOT NULL REFERENCES ads.audiences (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  email_hash text CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  phone_hash text CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL),
  recheck boolean NOT NULL DEFAULT false,
  recheck_reason text CHECK (recheck_reason IN ('consent_changed', 'erased')),
  added_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  PRIMARY KEY (audience_id, contact_id)
);
CREATE INDEX ads_members_contact_idx ON ads.audience_members (tenant_id, contact_id);
CREATE INDEX ads_members_recheck_idx ON ads.audience_members (tenant_id) WHERE recheck;
SELECT app.enable_tenant_isolation('ads.audience_members');
GRANT SELECT, INSERT, UPDATE, DELETE ON ads.audience_members TO whinmkt_app;

-- What happened to an audience, in counts and codes only (no person).
CREATE TABLE ads.audience_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  audience_id uuid NOT NULL REFERENCES ads.audiences (id),
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('create', 'refresh', 'removal', 'lookalike', 'delete', 'error')),
  trigger text NOT NULL CHECK (trigger IN ('person', 'daily', 'consent', 'erasure', 'system')),
  added integer NOT NULL DEFAULT 0,
  removed integer NOT NULL DEFAULT 0,
  error text CHECK (error ~ '^[a-z_]{1,64}$'),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_audience_log_idx ON ads.audience_log (tenant_id, audience_id, at DESC);
SELECT app.enable_tenant_isolation('ads.audience_log');
GRANT SELECT, INSERT ON ads.audience_log TO whinmkt_app;

-- Removal on consent withdrawal (M13-02): every way consent is recorded (the ledger API, imports,
-- the preference centre, STOP keywords, forms) inserts a ledger row; a row that is not "given"
-- marks the person's audience memberships for a re-check, so the ads job removes them from the
-- platform within minutes. Runs in the same transaction and company as the ledger row.
CREATE FUNCTION ads.consent_recheck() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'given' THEN
    UPDATE ads.audience_members SET recheck = true, recheck_reason = coalesce(recheck_reason, 'consent_changed')
     WHERE contact_id = NEW.contact_id AND tenant_id = NEW.tenant_id AND NOT recheck;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER consent_ads_recheck AFTER INSERT ON contacts.consent_records
  FOR EACH ROW EXECUTE FUNCTION ads.consent_recheck();

-- The same for a contact erased, merged away, or no longer active.
CREATE FUNCTION ads.contact_recheck() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.erased_at IS NOT NULL AND OLD.erased_at IS NULL) THEN
    UPDATE ads.audience_members SET recheck = true, recheck_reason = 'erased' WHERE contact_id = NEW.id AND tenant_id = NEW.tenant_id;
  ELSIF (NEW.status IS DISTINCT FROM OLD.status OR NEW.merged_into IS DISTINCT FROM OLD.merged_into) THEN
    UPDATE ads.audience_members SET recheck = true, recheck_reason = coalesce(recheck_reason, 'consent_changed') WHERE contact_id = NEW.id AND tenant_id = NEW.tenant_id AND NOT recheck;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER contact_ads_recheck AFTER UPDATE OF erased_at, status, merged_into ON contacts.contacts
  FOR EACH ROW EXECUTE FUNCTION ads.contact_recheck();

-- The ads job runs for every company with a connected ad account or a removal waiting.
CREATE FUNCTION ads.companies_with_work() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ads AS $$
  SELECT DISTINCT tenant_id FROM ads.accounts WHERE status <> 'disconnected'
  UNION
  SELECT DISTINCT tenant_id FROM ads.audience_members WHERE recheck
$$;
REVOKE ALL ON FUNCTION ads.companies_with_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ads.companies_with_work() TO whinmkt_app;

-- Down Migration

DROP FUNCTION ads.companies_with_work();
DROP TRIGGER contact_ads_recheck ON contacts.contacts;
DROP TRIGGER consent_ads_recheck ON contacts.consent_records;
DROP INDEX spend.entries_ads_idx;
ALTER TABLE spend.entries DROP CONSTRAINT entries_ads_day_check;
ALTER TABLE spend.entries DROP COLUMN ads_day;
ALTER TABLE spend.entries DROP COLUMN ads_campaign_id;
DROP SCHEMA ads CASCADE;
