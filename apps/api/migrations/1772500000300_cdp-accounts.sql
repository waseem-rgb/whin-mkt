-- Up Migration

-- M21-05: B2B accounts. A company (account) has a name, its website domain, industry, size band,
-- country and owner; contacts join it by their work email domain or by hand, each with a
-- buying-committee role. The account score (0–100) is kept with its reasons (WD-254).
CREATE TABLE cdp.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Lower case, no "www.", e.g. "acme.in". Never a free-mail domain (checked by the API).
  domain text CHECK (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' AND length(domain) <= 200),
  industry text CHECK (length(industry) <= 80),
  size_band text CHECK (size_band IN ('1_10', '11_50', '51_200', '201_1000', '1001_5000', '5001_plus')),
  country char(2) CHECK (country ~ '^[A-Z]{2}$'),
  owner_id uuid REFERENCES identity.users (id),
  score integer NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  -- [{ code, points, max, value }]: what the score is made of.
  score_reasons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(score_reasons) = 'array'),
  scored_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by uuid,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounts_domain_unique ON cdp.accounts (tenant_id, domain) WHERE domain IS NOT NULL AND status = 'active';
CREATE INDEX accounts_score_idx ON cdp.accounts (tenant_id, score DESC) WHERE status = 'active';
SELECT app.enable_tenant_isolation('cdp.accounts');
GRANT SELECT, INSERT, UPDATE ON cdp.accounts TO whinmkt_app;

-- A contact is in at most one account.
CREATE TABLE cdp.account_members (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  account_id uuid NOT NULL REFERENCES cdp.accounts (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  role text NOT NULL DEFAULT 'unknown' CHECK (role IN ('decision_maker', 'champion', 'influencer', 'user', 'blocker', 'unknown')),
  linked_via text NOT NULL CHECK (linked_via IN ('domain', 'hand')),
  added_by_name text CHECK (length(added_by_name) <= 200),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, contact_id),
  UNIQUE (tenant_id, contact_id)
);
CREATE INDEX account_members_account_idx ON cdp.account_members (tenant_id, account_id);
SELECT app.enable_tenant_isolation('cdp.account_members');
GRANT SELECT, INSERT, UPDATE, DELETE ON cdp.account_members TO whinmkt_app;

-- Companies with accounts (the periodic re-score), before any company is known.
CREATE FUNCTION cdp.companies_with_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, cdp AS $$
  SELECT DISTINCT tenant_id FROM cdp.accounts WHERE status = 'active'
$$;
REVOKE ALL ON FUNCTION cdp.companies_with_accounts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdp.companies_with_accounts() TO whinmkt_app;

-- Down Migration
DROP FUNCTION cdp.companies_with_accounts();
DROP TABLE cdp.account_members;
DROP TABLE cdp.accounts;
