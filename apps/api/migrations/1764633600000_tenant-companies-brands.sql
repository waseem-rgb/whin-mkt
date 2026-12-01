-- Up Migration

-- M00-04: companies (tenants) and their brands. Both are company-owned: row-level security keeps
-- each company's rows apart (app.enable_tenant_isolation), and the API role gets only the rights
-- it needs (no DELETE: brands are archived, never deleted).
CREATE SCHEMA tenant;
GRANT USAGE ON SCHEMA tenant TO whinmkt_app;

CREATE TABLE tenant.companies (
  id uuid PRIMARY KEY,
  -- A company is its own tenant: tenant_id is always its id (set from app.tenant_id on insert).
  tenant_id uuid NOT NULL CHECK (tenant_id = id),
  legal_name text NOT NULL CHECK (length(btrim(legal_name)) BETWEEN 1 AND 200),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  -- The country pack (IN or AE); fixed after creation.
  country text NOT NULL CHECK (country IN ('IN', 'AE')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 64),
  -- 1 = January … 12 = December. India's default is April, the UAE's January.
  fiscal_year_start_month smallint NOT NULL CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  -- UAE only: mainland, DIFC or ADGM (each has its own data-protection rules).
  jurisdiction text CHECK (jurisdiction IN ('mainland', 'difc', 'adgm')),
  -- How numbers are grouped: lakh (12,34,567) or international (1,234,567).
  number_format text NOT NULL CHECK (number_format IN ('lakh', 'international')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((country = 'AE') = (jurisdiction IS NOT NULL))
);
SELECT app.enable_tenant_isolation('tenant.companies');
GRANT SELECT, INSERT, UPDATE ON tenant.companies TO whinmkt_app;

CREATE TABLE tenant.brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  default_language text NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ar', 'hi')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Two brands of one company never share a name (ignoring case).
CREATE UNIQUE INDEX brands_name_unique ON tenant.brands (tenant_id, lower(name));
SELECT app.enable_tenant_isolation('tenant.brands');
GRANT SELECT, INSERT, UPDATE ON tenant.brands TO whinmkt_app;

-- Down Migration

DROP SCHEMA tenant CASCADE;
