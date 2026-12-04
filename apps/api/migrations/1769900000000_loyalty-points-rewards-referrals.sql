-- Up Migration

-- M15-01 loyalty programme and points: one programme per company (WD-205), earn rules by amount
-- band and by product / category, points from purchases recorded in WHIN-MKT or, when the owner
-- switches the source, from paid WHIN-Finance invoices (never both: a cut-over time, WD-206),
-- expiry (rolling or fixed, in the company's time zone) with warning messages, and an append-only
-- points ledger (earn, redeem, expire, adjust, reverse, referral), idempotent per source document.
-- M15-02 rewards and tiers: a reward catalogue (point cost, stock, validity), redemptions that
-- debit points and give a single-use discount code (or a WHIN-Finance credit note when linked),
-- tiers by points earned in a period with a multiplier and benefits, member messages.
-- M15-03 referral codes: a unique, non-guessable code and short link per member, friends who join
-- through it, both rewarded on the friend's first paid purchase, fraud checks, the report.
-- Points are whole numbers; money is numeric (never floating point). Every table is per company.

CREATE SCHEMA loyalty;
GRANT USAGE ON SCHEMA loyalty TO whinmkt_app;

-- ------------------------------------------------------------------ the programme (one per company)
CREATE TABLE loyalty.programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenant.companies (id),
  -- The programme's name per language ({"en": "Lotus Rewards", "hi": "…"}).
  name jsonb NOT NULL CHECK (jsonb_typeof(name) = 'object' AND length(name::text) <= 1000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  -- The brand member messages and the referral page go out as.
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- mkt: purchases recorded in WHIN-MKT; finance: paid WHIN-Finance invoices. Only documents dated
  -- on or after source_since earn (the cut-over).
  source text NOT NULL DEFAULT 'mkt' CHECK (source IN ('mkt', 'finance')),
  source_since timestamptz NOT NULL DEFAULT now(),
  expiry_kind text NOT NULL DEFAULT 'none' CHECK (expiry_kind IN ('none', 'rolling', 'fixed')),
  expiry_months integer NOT NULL DEFAULT 12 CHECK (expiry_months BETWEEN 1 AND 60),
  warn_days integer NOT NULL DEFAULT 30 CHECK (warn_days BETWEEN 0 AND 90),
  tier_period_months integer NOT NULL DEFAULT 12 CHECK (tier_period_months BETWEEN 1 AND 36),
  referral_enabled boolean NOT NULL DEFAULT true,
  referrer_points integer NOT NULL DEFAULT 500 CHECK (referrer_points BETWEEN 0 AND 1000000),
  friend_points integer NOT NULL DEFAULT 250 CHECK (friend_points BETWEEN 0 AND 1000000),
  -- A refund of the friend's first purchase within this many days takes both rewards back.
  referral_refund_days integer NOT NULL DEFAULT 14 CHECK (referral_refund_days BETWEEN 0 AND 365),
  -- More friends than this through one code in 24 hours: flagged for review.
  referral_daily_limit integer NOT NULL DEFAULT 5 CHECK (referral_daily_limit BETWEEN 1 AND 1000),
  -- Rewarded referrals per member per 365 days; above it: flagged.
  referral_yearly_cap integer NOT NULL DEFAULT 20 CHECK (referral_yearly_cap BETWEEN 1 AND 10000),
  -- The worker's place: contacts.events.seq of WHIN-MKT purchases seen; Finance cursors.
  mkt_cursor bigint NOT NULL DEFAULT 0,
  finance_cursors jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(finance_cursors) = 'object'),
  -- The company-local date the daily run (expiry, warnings, tiers, codes) last ran.
  daily_run_on date,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('loyalty.programmes');
GRANT SELECT, INSERT, UPDATE ON loyalty.programmes TO whinmkt_app;

-- ------------------------------------------------------------------ tiers
CREATE TABLE loyalty.tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name jsonb NOT NULL CHECK (jsonb_typeof(name) = 'object' AND length(name::text) <= 600),
  -- Points earned in the programme's period needed for the tier.
  min_points integer NOT NULL CHECK (min_points BETWEEN 0 AND 100000000),
  multiplier numeric(4, 2) NOT NULL DEFAULT 1 CHECK (multiplier BETWEEN 1 AND 10),
  benefits jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(benefits) = 'object' AND length(benefits::text) <= 3000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tiers_points_idx ON loyalty.tiers (tenant_id, min_points) WHERE status = 'active';
SELECT app.enable_tenant_isolation('loyalty.tiers');
GRANT SELECT, INSERT, UPDATE ON loyalty.tiers TO whinmkt_app;

-- ------------------------------------------------------------------ earn rules
CREATE TABLE loyalty.earn_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  -- amount: `points` for every `per_amount` spent, inside the band [min_amount, max_amount);
  -- product: purchases whose item or category matches get `points` extra and/or × multiplier.
  kind text NOT NULL CHECK (kind IN ('amount', 'product')),
  points integer NOT NULL DEFAULT 0 CHECK (points BETWEEN 0 AND 1000000),
  per_amount numeric(14, 2) CHECK (per_amount > 0),
  min_amount numeric(14, 2) CHECK (min_amount >= 0),
  max_amount numeric(14, 2) CHECK (max_amount > 0),
  match_field text CHECK (match_field IN ('item', 'category')),
  match_text text CHECK (length(btrim(match_text)) BETWEEN 1 AND 120),
  multiplier numeric(4, 2) NOT NULL DEFAULT 1 CHECK (multiplier BETWEEN 1 AND 10),
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'amount' OR (per_amount IS NOT NULL AND points > 0)),
  CHECK (kind <> 'product' OR (match_field IS NOT NULL AND match_text IS NOT NULL AND (points > 0 OR multiplier > 1))),
  CHECK (max_amount IS NULL OR min_amount IS NULL OR max_amount > min_amount)
);
CREATE INDEX earn_rules_idx ON loyalty.earn_rules (tenant_id, position);
SELECT app.enable_tenant_isolation('loyalty.earn_rules');
GRANT SELECT, INSERT, UPDATE ON loyalty.earn_rules TO whinmkt_app;

-- ------------------------------------------------------------------ members
CREATE TABLE loyalty.members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  tier_id uuid REFERENCES loyalty.tiers (id),
  tier_changed_at timestamptz,
  joined_via text NOT NULL CHECK (joined_via IN ('purchase', 'manual', 'referral', 'invoice')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  -- The referral code (10 characters, 50 bits, never guessable in practice); NULL once closed.
  referral_code text CHECK (referral_code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  referral_link_id uuid,
  referral_short_url text CHECK (length(referral_short_url) <= 300),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX members_contact_idx ON loyalty.members (tenant_id, contact_id);
CREATE UNIQUE INDEX members_code_idx ON loyalty.members (referral_code) WHERE referral_code IS NOT NULL;
SELECT app.enable_tenant_isolation('loyalty.members');
GRANT SELECT, INSERT, UPDATE ON loyalty.members TO whinmkt_app;

-- ------------------------------------------------------------------ the points ledger (append-only)
CREATE TABLE loyalty.ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  member_id uuid NOT NULL REFERENCES loyalty.members (id),
  kind text NOT NULL CHECK (kind IN ('earn', 'redeem', 'expire', 'adjust', 'reverse', 'referral')),
  -- Signed: credits are positive, debits negative.
  points integer NOT NULL CHECK (points <> 0 AND abs(points) <= 100000000),
  source text NOT NULL CHECK (source IN ('mkt_purchase', 'finance_invoice', 'redemption', 'expiry', 'manual', 'referral', 'refund', 'credit_note', 'redemption_cancelled')),
  -- The source document (order number, contact event id, invoice id, redemption id…).
  source_ref text CHECK (length(source_ref) <= 200),
  -- Makes every posting safe to repeat: one row per key per company.
  idem_key text NOT NULL CHECK (length(idem_key) BETWEEN 1 AND 300),
  amount numeric(18, 4) CHECK (amount >= 0),
  currency char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  -- Credits under fixed expiry: the end of the company-local day they expire.
  expires_at timestamptz,
  multiplier numeric(6, 2),
  note text CHECK (length(note) <= 300),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  CHECK (expires_at IS NULL OR points > 0)
);
CREATE UNIQUE INDEX ledger_idem_idx ON loyalty.ledger (tenant_id, idem_key);
CREATE INDEX ledger_member_idx ON loyalty.ledger (tenant_id, member_id, seq DESC);
CREATE INDEX ledger_source_idx ON loyalty.ledger (tenant_id, source, source_ref);
SELECT app.enable_tenant_isolation('loyalty.ledger');
GRANT SELECT, INSERT ON loyalty.ledger TO whinmkt_app;

-- ------------------------------------------------------------------ rewards
CREATE TABLE loyalty.rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name jsonb NOT NULL CHECK (jsonb_typeof(name) = 'object' AND length(name::text) <= 1000),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object' AND length(description::text) <= 3000),
  points_cost integer NOT NULL CHECK (points_cost BETWEEN 1 AND 100000000),
  -- The discount it gives: percent (1–100) or a fixed amount in the company's currency.
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value numeric(14, 2) NOT NULL CHECK (value > 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- NULL: no limit.
  stock integer CHECK (stock BETWEEN 0 AND 10000000),
  valid_from timestamptz,
  valid_until timestamptz,
  -- How long an issued code can be used.
  code_valid_days integer NOT NULL DEFAULT 90 CHECK (code_valid_days BETWEEN 1 AND 730),
  min_tier_id uuid REFERENCES loyalty.tiers (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  position integer NOT NULL DEFAULT 0,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'percent' OR value <= 100),
  CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until > valid_from)
);
SELECT app.enable_tenant_isolation('loyalty.rewards');
GRANT SELECT, INSERT, UPDATE ON loyalty.rewards TO whinmkt_app;

CREATE TABLE loyalty.redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  member_id uuid NOT NULL REFERENCES loyalty.members (id),
  reward_id uuid NOT NULL REFERENCES loyalty.rewards (id),
  points integer NOT NULL CHECK (points > 0),
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value numeric(14, 2) NOT NULL,
  currency char(3) NOT NULL,
  -- code: a single-use WHIN-MKT discount code; credit_note: WHIN-Finance (when linked).
  delivery text NOT NULL CHECK (delivery IN ('code', 'credit_note')),
  code text CHECK (code ~ '^LOY-[A-HJ-NP-Z2-9]{8}$'),
  credit_note_number text CHECK (length(credit_note_number) <= 60),
  status text NOT NULL CHECK (status IN ('issued', 'used', 'expired', 'cancelled', 'pending_credit_note')),
  expires_at timestamptz,
  used_at timestamptz,
  used_ref text CHECK (length(used_ref) <= 120),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((delivery = 'code') = (code IS NOT NULL))
);
CREATE UNIQUE INDEX redemptions_code_idx ON loyalty.redemptions (tenant_id, code) WHERE code IS NOT NULL;
CREATE INDEX redemptions_member_idx ON loyalty.redemptions (tenant_id, member_id, created_at DESC);
SELECT app.enable_tenant_isolation('loyalty.redemptions');
GRANT SELECT, INSERT, UPDATE ON loyalty.redemptions TO whinmkt_app;

-- ------------------------------------------------------------------ referrals
CREATE TABLE loyalty.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  referrer_member_id uuid NOT NULL REFERENCES loyalty.members (id),
  friend_contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  via text NOT NULL CHECK (via IN ('link', 'staff')),
  -- signed_up: waiting for the first paid purchase; rewarded; flagged: waiting for a person's
  -- review (the reward is held); rejected; reversed: the purchase was refunded in time.
  status text NOT NULL DEFAULT 'signed_up' CHECK (status IN ('signed_up', 'rewarded', 'flagged', 'rejected', 'reversed')),
  flags text[] NOT NULL DEFAULT '{}' CHECK (flags <@ ARRAY['same_device', 'same_network', 'same_household', 'velocity', 'cap_reached']::text[]),
  -- SHA-256 (with the API secret) of the device id and the address the friend joined from.
  device_hash text CHECK (device_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  purchase_ref text CHECK (length(purchase_ref) <= 200),
  purchase_amount numeric(18, 4),
  purchase_currency char(3),
  purchase_at timestamptz,
  rewarded_at timestamptz,
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  reversed_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX referrals_friend_idx ON loyalty.referrals (tenant_id, friend_contact_id);
CREATE INDEX referrals_referrer_idx ON loyalty.referrals (tenant_id, referrer_member_id, created_at DESC);
SELECT app.enable_tenant_isolation('loyalty.referrals');
GRANT SELECT, INSERT, UPDATE ON loyalty.referrals TO whinmkt_app;

-- The public referral page has no session: it finds the company of a code (and nothing else).
CREATE FUNCTION loyalty.company_of_code(code text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, loyalty AS $$
  SELECT m.tenant_id FROM loyalty.members m JOIN loyalty.programmes p ON p.tenant_id = m.tenant_id
   WHERE m.referral_code = code AND m.status = 'active' AND p.status = 'active' AND p.referral_enabled
$$;
REVOKE ALL ON FUNCTION loyalty.company_of_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION loyalty.company_of_code(text) TO whinmkt_app;

-- ------------------------------------------------------------------ member messages
CREATE TABLE loyalty.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  member_id uuid NOT NULL REFERENCES loyalty.members (id),
  kind text NOT NULL CHECK (kind IN ('reward_issued', 'points_expiring', 'tier_changed', 'referral_rewarded')),
  -- One message per key (e.g. one warning per expiry date).
  key text NOT NULL CHECK (length(key) <= 200),
  status text NOT NULL CHECK (status IN ('sent', 'blocked', 'failed')),
  reasons jsonb NOT NULL DEFAULT '[]',
  provider_message_id text CHECK (length(provider_message_id) <= 300),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX messages_key_idx ON loyalty.messages (tenant_id, key);
CREATE INDEX messages_member_idx ON loyalty.messages (tenant_id, member_id, created_at DESC);
SELECT app.enable_tenant_isolation('loyalty.messages');
GRANT SELECT, INSERT ON loyalty.messages TO whinmkt_app;

-- ------------------------------------------------------------------ the loyalty worker (every 60 s)
CREATE FUNCTION loyalty.companies_with_work() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, loyalty AS $$
  SELECT tenant_id FROM loyalty.programmes WHERE status = 'active'
$$;
REVOKE ALL ON FUNCTION loyalty.companies_with_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION loyalty.companies_with_work() TO whinmkt_app;

-- Down Migration
DROP FUNCTION loyalty.companies_with_work();
DROP FUNCTION loyalty.company_of_code(text);
DROP TABLE loyalty.messages, loyalty.referrals, loyalty.redemptions, loyalty.rewards, loyalty.ledger, loyalty.members, loyalty.earn_rules, loyalty.tiers, loyalty.programmes;
DROP SCHEMA loyalty;
