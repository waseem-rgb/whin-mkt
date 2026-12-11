-- M26-04 Website and app personalisation (WD-354): placements per brand — a banner or a pop-up that
-- shows a content block on pages matching a path, or a product sort for a page — and, per pop-up and
-- person, when it was last given (at most once per person per chosen number of days).

-- Up Migration
CREATE TABLE personal.placements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('banner', 'popup', 'product_sort')),
  -- A path ("/shop") or a prefix ("/shop*"); "*" for every page.
  page text NOT NULL CHECK (page ~ '^(\*|/[A-Za-z0-9/_.~-]{0,199}\*?)$'),
  block_id uuid REFERENCES personal.blocks (id),
  CHECK ((kind = 'product_sort') = (block_id IS NULL)),
  category text NOT NULL DEFAULT 'promotional' CHECK (category IN ('promotional', 'service')),
  every_days integer NOT NULL DEFAULT 7 CHECK (every_days BETWEEN 1 AND 365),
  control_pct integer NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 5 AND 50),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX placements_live_idx ON personal.placements (tenant_id, brand_id, status);
SELECT app.enable_tenant_isolation('personal.placements');
GRANT SELECT, INSERT, UPDATE ON personal.placements TO whinmkt_app;

CREATE TABLE personal.popup_given (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  placement_id uuid NOT NULL REFERENCES personal.placements (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  given_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, placement_id, contact_id)
);
SELECT app.enable_tenant_isolation('personal.popup_given');
GRANT SELECT, INSERT, UPDATE, DELETE ON personal.popup_given TO whinmkt_app;

-- Down Migration
DROP TABLE personal.popup_given;
DROP TABLE personal.placements;
