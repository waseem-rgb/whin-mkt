-- Up Migration

-- M20-11: the Send Governor. One set of send rules per company (caps across ALL channels, quiet
-- hours in the person's own time zone, duplicates), a ledger of every decision it took (the caps
-- count the allowed marketing messages in it), and the person's own time zone on the contact.
ALTER TABLE channels.company_settings
  ADD COLUMN send_rules jsonb,
  ADD COLUMN rules_changed_by_name text CHECK (length(rules_changed_by_name) <= 200),
  ADD COLUMN rules_changed_at timestamptz;

CREATE TABLE channels.governor_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- The message's own reference (e.g. email:<message id>); one admitted decision per reference.
  ref text CHECK (length(ref) <= 200),
  contact_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp', 'push', 'rcs', 'inapp', 'voice', 'mail')),
  category text NOT NULL CHECK (length(category) <= 40),
  marketing boolean NOT NULL,
  dedup_key text CHECK (length(dedup_key) <= 200),
  decision text NOT NULL CHECK (decision IN ('allow', 'defer', 'block')),
  code text CHECK (length(code) <= 60),
  next_at timestamptz,
  decided_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('channels.governor_ledger');
CREATE UNIQUE INDEX governor_ledger_ref ON channels.governor_ledger (tenant_id, ref) WHERE decision = 'allow' AND ref IS NOT NULL;
CREATE INDEX governor_ledger_contact ON channels.governor_ledger (tenant_id, contact_id, decided_at DESC) WHERE decision = 'allow';
CREATE INDEX governor_ledger_decided ON channels.governor_ledger (tenant_id, decided_at);
GRANT SELECT, INSERT, DELETE ON channels.governor_ledger TO whinmkt_app;

-- Ledger rows older than 35 days are not needed by any rule (the longest cap is 7 days).
CREATE FUNCTION channels.purge_governor_ledger() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH gone AS (DELETE FROM channels.governor_ledger WHERE decided_at < now() - interval '35 days' RETURNING 1) SELECT count(*) FROM gone;
$$;
REVOKE ALL ON FUNCTION channels.purge_governor_ledger() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION channels.purge_governor_ledger() TO whinmkt_app;

-- The person's own time zone (IANA name); empty: their country's, else the company's.
ALTER TABLE contacts.contacts ADD COLUMN time_zone text CHECK (length(time_zone) BETWEEN 1 AND 64);

-- Down Migration

ALTER TABLE contacts.contacts DROP COLUMN time_zone;
DROP FUNCTION channels.purge_governor_ledger();
DROP TABLE channels.governor_ledger;
ALTER TABLE channels.company_settings DROP COLUMN send_rules, DROP COLUMN rules_changed_by_name, DROP COLUMN rules_changed_at;
