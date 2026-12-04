-- Up Migration

-- M13-03 offline conversions: lead, qualified, won and paid events of leads that came from ads are
-- sent back to the ad platforms (Google through the Data Manager API, Meta and LinkedIn through
-- their Conversions APIs; here only the local mocks, WD-170) as hashed identifiers and click ids,
-- only with the consent the country pack asks (WD-177), with an upload log, per-event errors,
-- retries and dedupe by event id. Nothing personal is kept here: identifiers are worked out and
-- hashed at upload time and never stored or logged.
-- M13-04 ads pacing: the Ads agent's daily pacing check of ad campaign daily budgets against the
-- spend caps (the WHIN campaign's budget and its budget line), its suggestions and the budget
-- changes made (by the agent within limits or by a person), each one logged and undoable.

-- ------------------------------------------------------------------ click ids on leads (WD-178)
ALTER TABLE pipeline.records ADD COLUMN click_ids jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(click_ids) = 'object');

-- ------------------------------------------------------------------ conversions
ALTER TABLE ads.accounts ADD COLUMN conversions_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE ads.accounts ADD COLUMN conversion_events text[] NOT NULL DEFAULT ARRAY['lead', 'qualified', 'won', 'paid']
  CHECK (conversion_events <@ ARRAY['lead', 'qualified', 'won', 'paid']::text[]);
ALTER TABLE ads.accounts ADD COLUMN conversions_updated_by_name text;
ALTER TABLE ads.accounts ADD COLUMN conversions_updated_at timestamptz;
-- Uploads that failed in a row; at 3 the Inbox is told once (closed by the next good upload).
ALTER TABLE ads.accounts ADD COLUMN conversion_fail_streak integer NOT NULL DEFAULT 0;
ALTER TABLE ads.accounts ADD COLUMN conversion_alert_request_id uuid;

-- One row per conversion event and ad account. event_id is the dedupe key the platform gets too.
CREATE TABLE ads.conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES ads.accounts (id),
  lead_id uuid NOT NULL REFERENCES pipeline.records (id),
  event text NOT NULL CHECK (event IN ('lead', 'qualified', 'won', 'paid')),
  event_id text NOT NULL CHECK (event_id ~ '^whin-[a-z0-9-]{1,120}$'),
  occurred_at timestamptz NOT NULL,
  value numeric(18, 4) CHECK (value IS NULL OR value >= 0),
  currency char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  CHECK ((value IS NULL) = (currency IS NULL)),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  -- A skip reason or an error code (never a platform message).
  reason text CHECK (reason ~ '^[a-z_]{1,64}$'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  -- What the platform could match on (email, phone, click_id): names only, never values.
  matched_with text[] NOT NULL DEFAULT '{}',
  upload_id uuid,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (account_id, event_id)
);
CREATE INDEX ads_conversions_due_idx ON ads.conversions (tenant_id, account_id, next_attempt_at) WHERE status = 'pending';
CREATE INDEX ads_conversions_recent_idx ON ads.conversions (tenant_id, created_at DESC);
CREATE INDEX ads_conversions_lead_idx ON ads.conversions (tenant_id, lead_id);
SELECT app.enable_tenant_isolation('ads.conversions');
GRANT SELECT, INSERT, UPDATE ON ads.conversions TO whinmkt_app;

-- Every upload to a platform: when, how many sent / failed / left out, and an account-level error.
CREATE TABLE ads.conversion_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES ads.accounts (id),
  at timestamptz NOT NULL DEFAULT now(),
  trigger text NOT NULL CHECK (trigger IN ('auto', 'manual', 'retry')),
  status text NOT NULL CHECK (status IN ('ok', 'partly', 'failed')),
  sent integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  duplicates integer NOT NULL DEFAULT 0,
  error text CHECK (error ~ '^[a-z_]{1,64}$'),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_conversion_uploads_idx ON ads.conversion_uploads (tenant_id, account_id, at DESC);
SELECT app.enable_tenant_isolation('ads.conversion_uploads');
GRANT SELECT, INSERT, UPDATE, DELETE ON ads.conversion_uploads TO whinmkt_app;

-- ------------------------------------------------------------------ pacing (M13-04)
-- The platform's daily budget of each ad campaign (the account's currency), read by the sync.
ALTER TABLE ads.campaigns ADD COLUMN daily_budget numeric(18, 4) CHECK (daily_budget IS NULL OR daily_budget >= 0);
-- Set when WHIN-MKT changed the budget on the platform (the mock remembers it from here).
ALTER TABLE ads.campaigns ADD COLUMN budget_set_at timestamptz;

-- The company's pacing settings. Act needs an Owner or Marketing manager (budget:approve).
CREATE TABLE ads.pacing_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  mode text NOT NULL DEFAULT 'suggest' CHECK (mode IN ('suggest', 'act')),
  -- The most one change may raise a daily budget, in percent (lowering to keep a cap is not limited).
  max_change_percent integer NOT NULL DEFAULT 20 CHECK (max_change_percent BETWEEN 1 AND 50),
  -- The most budget changes the agent may make in a day (company time).
  max_changes_per_day integer NOT NULL DEFAULT 5 CHECK (max_changes_per_day BETWEEN 1 AND 20),
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('ads.pacing_settings');
GRANT SELECT, INSERT, UPDATE ON ads.pacing_settings TO whinmkt_app;

-- Every pacing check: the day (company time), what started it, the agent's run and the outcome.
CREATE TABLE ads.pacing_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  day date NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('daily', 'manual')),
  mode text NOT NULL CHECK (mode IN ('suggest', 'act')),
  status text NOT NULL CHECK (status IN ('done', 'skipped', 'held')),
  outcome_code text CHECK (outcome_code ~ '^[a-z_]{1,64}$'),
  run_id uuid,
  campaigns integer NOT NULL DEFAULT 0,
  suggestions integer NOT NULL DEFAULT 0,
  applied integer NOT NULL DEFAULT 0,
  inbox_request_id uuid,
  by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_pacing_checks_idx ON ads.pacing_checks (tenant_id, created_at DESC);
CREATE UNIQUE INDEX ads_pacing_checks_daily_idx ON ads.pacing_checks (tenant_id, day) WHERE trigger = 'daily';
SELECT app.enable_tenant_isolation('ads.pacing_checks');
GRANT SELECT, INSERT, UPDATE ON ads.pacing_checks TO whinmkt_app;

-- The change log: each suggestion and each budget change on a platform, with before and after,
-- the cap it was checked against, who made it and its undo.
CREATE TABLE ads.budget_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  check_id uuid REFERENCES ads.pacing_checks (id),
  ad_campaign_id uuid NOT NULL REFERENCES ads.campaigns (id),
  status text NOT NULL CHECK (status IN ('suggested', 'applied', 'dismissed', 'undone', 'refused', 'outdated')),
  before_budget numeric(18, 4) NOT NULL CHECK (before_budget >= 0),
  after_budget numeric(18, 4) NOT NULL CHECK (after_budget >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- [{ code, params }] (pacing-rules reason codes) and the agent's confidence ("0.90").
  reasons jsonb NOT NULL DEFAULT '[]',
  confidence numeric(3, 2),
  -- The cap it was checked against: { kind, remaining, daysLeft, planned } (amounts as text).
  cap jsonb NOT NULL DEFAULT '{}',
  refused_code text CHECK (refused_code ~ '^[a-z_]{1,64}$'),
  -- Who: the Ads agent (on behalf of a person) or a person.
  made_by text NOT NULL CHECK (made_by IN ('agent', 'person')),
  by_name text NOT NULL DEFAULT '',
  run_id uuid,
  applied_at timestamptz,
  undone_at timestamptz,
  undone_by_name text,
  -- The change that undid this one, or the change this one undoes.
  undo_of uuid REFERENCES ads.budget_changes (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX ads_budget_changes_idx ON ads.budget_changes (tenant_id, created_at DESC);
CREATE INDEX ads_budget_changes_campaign_idx ON ads.budget_changes (tenant_id, ad_campaign_id, created_at DESC);
SELECT app.enable_tenant_isolation('ads.budget_changes');
GRANT SELECT, INSERT, UPDATE ON ads.budget_changes TO whinmkt_app;

-- Down Migration

DROP TABLE ads.budget_changes;
DROP TABLE ads.pacing_checks;
DROP TABLE ads.pacing_settings;
ALTER TABLE ads.campaigns DROP COLUMN budget_set_at;
ALTER TABLE ads.campaigns DROP COLUMN daily_budget;
DROP TABLE ads.conversion_uploads;
DROP TABLE ads.conversions;
ALTER TABLE ads.accounts DROP COLUMN conversion_alert_request_id;
ALTER TABLE ads.accounts DROP COLUMN conversion_fail_streak;
ALTER TABLE ads.accounts DROP COLUMN conversions_updated_at;
ALTER TABLE ads.accounts DROP COLUMN conversions_updated_by_name;
ALTER TABLE ads.accounts DROP COLUMN conversion_events;
ALTER TABLE ads.accounts DROP COLUMN conversions_enabled;
ALTER TABLE pipeline.records DROP COLUMN click_ids;
