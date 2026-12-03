-- Up Migration

-- M11 system test fix round (CW5): each email / WhatsApp / SMS click and form answer names a website
-- visitor only once. The used references are kept here (not only on the visitor row, where a later
-- link to someone else would overwrite them). Deleted after the pack's retention days.
CREATE TABLE tracking.used_refs (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  ref text NOT NULL CHECK (ref ~ '^(click|form):[0-9a-f-]{36}$'),
  used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ref)
);
CREATE INDEX used_refs_used_at_idx ON tracking.used_refs (tenant_id, used_at);
-- The references already used (before tenant separation is switched on for the new table).
INSERT INTO tracking.used_refs (tenant_id, ref, used_at)
  SELECT tenant_id, identified_ref, coalesce(identified_at, now()) FROM tracking.visitors WHERE identified_ref ~ '^(click|form):[0-9a-f-]{36}$'
  ON CONFLICT DO NOTHING;

SELECT app.enable_tenant_isolation('tracking.used_refs');
GRANT SELECT, INSERT, DELETE ON tracking.used_refs TO whinmkt_app;

-- Down Migration

DROP TABLE tracking.used_refs;
