-- M28-06: offline conversions (store sales, phone orders, invoices paid elsewhere) uploaded as CSV or
-- through the API. People are matched on SHA-256 hashes of their email or phone; raw identifiers are
-- never stored. A matched sale becomes a purchase on the person's timeline (once per order).

-- Up Migration
CREATE TABLE attribution.offline_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  via text NOT NULL CHECK (via IN ('csv', 'api')),
  rows_total integer NOT NULL CHECK (rows_total >= 0),
  matched integer NOT NULL DEFAULT 0 CHECK (matched >= 0),
  unmatched integer NOT NULL DEFAULT 0 CHECK (unmatched >= 0),
  duplicates integer NOT NULL DEFAULT 0 CHECK (duplicates >= 0),
  invalid integer NOT NULL DEFAULT 0 CHECK (invalid >= 0),
  -- Matched sales queued for the ad platform their person's lead came from (sent only with consent).
  queued_for_ads integer NOT NULL DEFAULT 0 CHECK (queued_for_ads >= 0),
  -- [{ row, code }]: the first 100 rows that could not be used (codes only, no values).
  problems jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(problems) = 'array' AND pg_column_size(problems) <= 20000),
  created_by_name text CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offline_uploads_recent_idx ON attribution.offline_uploads (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('attribution.offline_uploads');
GRANT SELECT, INSERT, UPDATE, DELETE ON attribution.offline_uploads TO whinmkt_app;

CREATE TABLE attribution.offline_conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  upload_id uuid NOT NULL REFERENCES attribution.offline_uploads (id) ON DELETE CASCADE,
  order_ref text NOT NULL CHECK (length(order_ref) BETWEEN 1 AND 100),
  email_hash char(64) CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  phone_hash char(64) CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  contact_id uuid REFERENCES contacts.contacts (id),
  amount numeric(18, 2) NOT NULL CHECK (amount >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  occurred_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('matched', 'unmatched')),
  CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL),
  CHECK ((status = 'matched') = (contact_id IS NOT NULL)),
  UNIQUE (tenant_id, order_ref)
);
CREATE INDEX offline_conversions_upload_idx ON attribution.offline_conversions (tenant_id, upload_id);
SELECT app.enable_tenant_isolation('attribution.offline_conversions');
GRANT SELECT, INSERT, UPDATE, DELETE ON attribution.offline_conversions TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS attribution.offline_conversions;
DROP TABLE IF EXISTS attribution.offline_uploads;
