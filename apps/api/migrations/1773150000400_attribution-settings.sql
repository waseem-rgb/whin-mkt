-- M28-05: Attribution 2 settings of a company: the gross margin used for the payback period.

-- Up Migration
CREATE TABLE attribution.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  gross_margin_pct numeric(5, 2) CHECK (gross_margin_pct > 0 AND gross_margin_pct <= 100),
  updated_by_name text CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('attribution.settings');
GRANT SELECT, INSERT, UPDATE ON attribution.settings TO whinmkt_app;

-- Down Migration
DROP TABLE IF EXISTS attribution.settings;
