-- Up Migration

-- M03-04, M03-03: spend actuals (entered, imported, or from WHIN-Finance) and the budget lines
-- sent to WHIN-Finance. ADR-0002: built-in spend works with no other app; when the company makes
-- WHIN-Finance its spend source, the Finance mirror is used instead and built-in entries are kept,
-- labelled, and left out of totals (never double counted). Nothing is deleted: no DELETE grants.

-- A budget line's stable identity across plan versions (a change request copies the lines as new
-- rows): spend is tagged to the slot, and the Finance budget is keyed by it. A new line's slot is
-- its own id (NOT NULL is checked after this BEFORE trigger fills it).
ALTER TABLE planning.budget_lines ADD COLUMN slot_id uuid;
UPDATE planning.budget_lines SET slot_id = id;
ALTER TABLE planning.budget_lines ALTER COLUMN slot_id SET NOT NULL;
CREATE FUNCTION planning.budget_line_slot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.slot_id := coalesce(NEW.slot_id, NEW.id);
  RETURN NEW;
END
$$;
CREATE TRIGGER budget_line_slot BEFORE INSERT ON planning.budget_lines
  FOR EACH ROW EXECUTE FUNCTION planning.budget_line_slot();
CREATE INDEX budget_lines_slot_idx ON planning.budget_lines (tenant_id, slot_id);

CREATE SCHEMA spend;
GRANT USAGE ON SCHEMA spend TO whinmkt_app;

-- One row per company: where spend comes from, and the Finance refresh state.
CREATE TABLE spend.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  source text NOT NULL DEFAULT 'builtin' CHECK (source IN ('builtin', 'finance')),
  changed_at timestamptz,
  changed_by uuid,
  refreshed_at timestamptz,
  refresh_status text NOT NULL DEFAULT 'never' CHECK (refresh_status IN ('never', 'ok', 'failed')),
  refresh_reason text CHECK (refresh_reason IS NULL OR refresh_reason ~ '^[a-z_]{1,64}$'),
  -- Finance cursors per kind: { "purchaseOrders": "12", "bills": "40", "cardSpend": "7" }.
  cursors jsonb NOT NULL DEFAULT '{}'
);
SELECT app.enable_tenant_isolation('spend.settings');
GRANT SELECT, INSERT, UPDATE ON spend.settings TO whinmkt_app;

-- Receipts are kept in the database (no cloud storage; no virus scan here: KNOWN_GAPS).
CREATE TABLE spend.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  data bytea NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('spend.receipts');
GRANT SELECT, INSERT ON spend.receipts TO whinmkt_app;

-- Spreadsheet imports (mapping → preview → all-or-nothing), like contact imports.
CREATE TABLE spend.imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  file_name text NOT NULL,
  format text NOT NULL CHECK (format IN ('csv', 'xlsx')),
  headings text[] NOT NULL,
  row_count integer NOT NULL,
  rows jsonb NOT NULL,
  mapping jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'done', 'discarded')),
  created_count integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);
SELECT app.enable_tenant_isolation('spend.imports');
GRANT SELECT, INSERT, UPDATE ON spend.imports TO whinmkt_app;

-- Built-in spend: entered by hand or imported. Amounts in the company currency (exact decimals);
-- the original currency and amount are only stored (no conversion).
CREATE TABLE spend.entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  entry_date date NOT NULL,
  amount numeric(18, 4) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  original_currency char(3) CHECK (original_currency ~ '^[A-Z]{3}$'),
  original_amount numeric(18, 4) CHECK (original_amount > 0),
  rate_note text CHECK (length(rate_note) <= 120),
  vendor text NOT NULL CHECK (length(vendor) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  channel text CHECK (channel IN ('email', 'whatsapp', 'sms', 'push', 'social', 'ads', 'events', 'content', 'other')),
  -- The plan and budget line slot it is tagged to; null = untagged.
  plan_id uuid REFERENCES planning.plans (id),
  slot_id uuid,
  CHECK ((plan_id IS NULL) = (slot_id IS NULL)),
  status text NOT NULL CHECK (status IN ('committed', 'actual')),
  receipt_id uuid REFERENCES spend.receipts (id),
  import_id uuid REFERENCES spend.imports (id),
  removed boolean NOT NULL DEFAULT false,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('spend.entries');
CREATE INDEX entries_tenant_date_idx ON spend.entries (tenant_id, entry_date DESC);
CREATE INDEX entries_slot_idx ON spend.entries (tenant_id, plan_id, slot_id);
GRANT SELECT, INSERT, UPDATE ON spend.entries TO whinmkt_app;

-- The local mirror of WHIN-Finance spend: purchase orders (committed), bills and card spend
-- (actual). Refreshed by cursor; a person may tag an item locally (local_plan_id/local_slot_id),
-- which a refresh never overwrites.
CREATE TABLE spend.finance_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  kind text NOT NULL CHECK (kind IN ('purchase_order', 'bill', 'card_spend')),
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 100),
  number text NOT NULL DEFAULT '',
  finance_status text NOT NULL,
  item_date date NOT NULL,
  amount numeric(18, 4) NOT NULL,
  currency char(3) NOT NULL,
  vendor text NOT NULL DEFAULT '',
  cost_centre_code text,
  marketing_reference text,
  purchase_order_id text,
  finance_updated_at timestamptz,
  pulled_at timestamptz NOT NULL DEFAULT now(),
  local_plan_id uuid REFERENCES planning.plans (id),
  local_slot_id uuid,
  tagged_by uuid,
  tagged_at timestamptz,
  UNIQUE (tenant_id, kind, source_id)
);
SELECT app.enable_tenant_isolation('spend.finance_items');
GRANT SELECT, INSERT, UPDATE ON spend.finance_items TO whinmkt_app;

-- M03-03: each budget line slot's budget in WHIN-Finance: its id there, what was sent, the state.
CREATE TABLE spend.finance_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  plan_id uuid NOT NULL REFERENCES planning.plans (id),
  slot_id uuid NOT NULL,
  cost_centre_code text NOT NULL,
  finance_id text,
  amount numeric(18, 4) NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'synced', 'failed')),
  reason text CHECK (reason IS NULL OR reason ~ '^[a-z_]{1,64}$'),
  attempts integer NOT NULL DEFAULT 0,
  synced_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slot_id)
);
SELECT app.enable_tenant_isolation('spend.finance_budgets');
GRANT SELECT, INSERT, UPDATE ON spend.finance_budgets TO whinmkt_app;

-- The 15-minute refresh and budget push run for each company that uses them.
CREATE FUNCTION spend.companies_to_refresh() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, spend AS $$
  SELECT tenant_id FROM spend.settings WHERE source = 'finance'
  UNION
  SELECT DISTINCT tenant_id FROM spend.finance_budgets WHERE status = 'pending'
$$;
REVOKE ALL ON FUNCTION spend.companies_to_refresh() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION spend.companies_to_refresh() TO whinmkt_app;

-- Down Migration

DROP SCHEMA spend CASCADE;
DROP TRIGGER budget_line_slot ON planning.budget_lines;
DROP FUNCTION planning.budget_line_slot();
DROP INDEX planning.budget_lines_slot_idx;
ALTER TABLE planning.budget_lines DROP COLUMN slot_id;
