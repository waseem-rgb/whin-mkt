-- Up Migration

-- M18-01 (WD-230): the Google Maps business finder. Businesses come only through the official
-- Google Places API (or the local mock). Google's terms let us keep only the place ID long term,
-- so a prospect row holds the place ID and our own work on it (owner, campaign, status, notes);
-- the business's name, phone, address and website are read from Google when shown.
-- Prospects are NOT contacts: they have no consent and never enter segments, sends or journeys.
CREATE SCHEMA prospects;
GRANT USAGE ON SCHEMA prospects TO whinmkt_app;

CREATE TABLE prospects.places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid REFERENCES tenant.brands (id),
  -- Google's place ID (or a mock_ id from the local practice finder).
  place_id text NOT NULL CHECK (place_id ~ '^[A-Za-z0-9_-]+$' AND length(place_id) <= 300),
  provider text NOT NULL CHECK (provider IN ('google', 'mock')),
  campaign_id uuid REFERENCES campaigns.campaigns (id) ON DELETE SET NULL,
  owner_id uuid REFERENCES identity.users (id),
  -- M18-02 works these; a new prospect is 'new'.
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted')),
  lead_id uuid,
  notes text CHECK (length(notes) <= 2000),
  -- The search it was saved from (our own words, not Google content).
  search_text text CHECK (length(search_text) <= 300),
  created_by uuid NOT NULL REFERENCES identity.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, place_id)
);
CREATE INDEX places_tenant_created ON prospects.places (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('prospects.places');
GRANT SELECT, INSERT, UPDATE, DELETE ON prospects.places TO whinmkt_app;

-- Every search, for the daily cap and (later) the wallet charge.
CREATE TABLE prospects.searches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  user_id uuid NOT NULL REFERENCES identity.users (id),
  search_text text NOT NULL CHECK (length(search_text) <= 300),
  provider text NOT NULL CHECK (provider IN ('google', 'mock')),
  results integer NOT NULL CHECK (results >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX searches_tenant_created ON prospects.searches (tenant_id, created_at DESC);
SELECT app.enable_tenant_isolation('prospects.searches');
GRANT SELECT, INSERT, UPDATE ON prospects.searches TO whinmkt_app;

-- Down Migration
DROP TABLE prospects.searches;
DROP TABLE prospects.places;
DROP SCHEMA prospects;
