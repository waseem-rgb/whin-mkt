-- M28-04: B2B opportunities (deals) for the full funnel. Kept in WHIN-MKT so the funnel works on its
-- own (ADR-0002); when WHIN-CRM is linked its deal stage changes fill and update them (origin 'crm').

-- Up Migration
CREATE TABLE attribution.opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  lead_id uuid REFERENCES pipeline.records (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  account_id uuid REFERENCES cdp.accounts (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  outcome text NOT NULL DEFAULT 'open' CHECK (outcome IN ('open', 'won', 'lost')),
  -- The stage's own name (from WHIN-CRM, e.g. "proposal"); free text, shown as it is.
  stage text CHECK (length(stage) <= 60),
  amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  origin text NOT NULL CHECK (origin IN ('hand', 'crm')),
  external_id text CHECK (length(external_id) BETWEEN 1 AND 100),
  opened_at timestamptz NOT NULL,
  closed_at timestamptz,
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((origin = 'crm') = (external_id IS NOT NULL)),
  CHECK ((outcome = 'open') = (closed_at IS NULL)),
  UNIQUE (tenant_id, origin, external_id)
);
CREATE INDEX opportunities_opened_idx ON attribution.opportunities (tenant_id, opened_at DESC);
CREATE INDEX opportunities_lead_idx ON attribution.opportunities (tenant_id, lead_id);
CREATE INDEX opportunities_account_idx ON attribution.opportunities (tenant_id, account_id);
SELECT app.enable_tenant_isolation('attribution.opportunities');
GRANT SELECT, INSERT, UPDATE, DELETE ON attribution.opportunities TO whinmkt_app;

-- Where "Get deals from WHIN-CRM" stopped reading deal stage changes (one row per company).
CREATE TABLE attribution.crm_cursor (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  cursor text CHECK (length(cursor) <= 100),
  synced_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('attribution.crm_cursor');
GRANT SELECT, INSERT, UPDATE ON attribution.crm_cursor TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS attribution.crm_cursor;
DROP TABLE IF EXISTS attribution.opportunities;
