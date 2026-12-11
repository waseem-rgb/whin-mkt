-- M20-10: direct mail. A person's postal address (one per contact, kept apart from the contact row;
-- erased with the person), marked undeliverable when a piece comes back. The pieces themselves are
-- channels.messages (channel 'mail'); the print partner is a channels.providers set-up.

-- Up Migration
CREATE TABLE contacts.postal_addresses (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  line1 text NOT NULL CHECK (length(btrim(line1)) BETWEEN 1 AND 200),
  line2 text CHECK (length(line2) <= 200),
  city text NOT NULL CHECK (length(btrim(city)) BETWEEN 1 AND 100),
  region text CHECK (length(region) <= 100),
  postal_code text CHECK (postal_code ~ '^[A-Za-z0-9 -]{2,12}$'),
  country char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  undeliverable boolean NOT NULL DEFAULT false,
  undeliverable_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contact_id)
);
SELECT app.enable_tenant_isolation('contacts.postal_addresses');
GRANT SELECT, INSERT, UPDATE, DELETE ON contacts.postal_addresses TO whinmkt_app;

-- Down Migration
DROP TABLE contacts.postal_addresses;
