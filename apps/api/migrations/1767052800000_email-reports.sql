-- Up Migration

-- M06-05: email reports.
-- 1. Tracked links: every https link in a sent email points at a signed per-message address
--    (/r/<token>) that records the click and sends the reader on to the address recorded here for
--    the send (never anywhere else: no open redirect).
-- 2. Provider open events carry a "machine open" flag (Apple Mail Privacy Protection and similar
--    proxies), worked out when the event comes in; the user agent and IP address are not kept.
--    Each event is tied to the recipient row it was applied to.
-- 3. WHIN-MKT's own order records (standalone first, ADR-0002): orders from the shop (locally: the
--    sample shop), attributed to email clicks by the rule in WD-40. Money is numeric, never float.

CREATE TABLE email.send_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  send_id uuid NOT NULL REFERENCES email.sends (id),
  -- Where the link first appears in the email (1 = first).
  position integer NOT NULL CHECK (position BETWEEN 1 AND 1000),
  url text NOT NULL CHECK (length(url) <= 2000 AND url ~ '^https://[^\s<>"]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, send_id, url)
);
CREATE INDEX send_links_send_idx ON email.send_links (tenant_id, send_id, position);
SELECT app.enable_tenant_isolation('email.send_links');
GRANT SELECT, INSERT ON email.send_links TO whinmkt_app;

CREATE TABLE email.link_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  send_id uuid NOT NULL REFERENCES email.sends (id),
  message_id uuid NOT NULL REFERENCES email.send_messages (id),
  link_id uuid NOT NULL REFERENCES email.send_links (id),
  clicked_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX link_clicks_send_idx ON email.link_clicks (tenant_id, send_id, link_id);
CREATE INDEX link_clicks_message_idx ON email.link_clicks (tenant_id, message_id, clicked_at);
SELECT app.enable_tenant_isolation('email.link_clicks');
GRANT SELECT, INSERT ON email.link_clicks TO whinmkt_app;

ALTER TABLE email.provider_events ADD COLUMN machine_open boolean NOT NULL DEFAULT false;
ALTER TABLE email.provider_events ADD COLUMN send_message_id uuid REFERENCES email.send_messages (id);
CREATE INDEX provider_events_message_idx ON email.provider_events (tenant_id, send_message_id, type) WHERE send_message_id IS NOT NULL;
GRANT UPDATE (send_message_id) ON email.provider_events TO whinmkt_app;

-- The first open that was not a machine open (a click also counts: a person clicked).
ALTER TABLE email.send_messages ADD COLUMN human_opened_at timestamptz;
-- Opens recorded before this change carry no machine flag: they count as opened by a person.
UPDATE email.send_messages SET human_opened_at = opened_at WHERE opened_at IS NOT NULL;

CREATE SCHEMA sales;
GRANT USAGE ON SCHEMA sales TO whinmkt_app;

CREATE TABLE sales.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  -- mock_shop = the local sample shop; manual and import later; finance when linked.
  source text NOT NULL CHECK (source IN ('mock_shop', 'manual', 'import', 'finance')),
  external_id text NOT NULL CHECK (length(btrim(external_id)) BETWEEN 1 AND 100),
  contact_id uuid REFERENCES contacts.contacts (id),
  email text CHECK (email IS NULL OR (email = lower(email) AND length(email) <= 254)),
  -- The email click the shop passed back (the wmc= value on the landing address), when it did.
  click_id uuid,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount numeric(18, 4) NOT NULL CHECK (amount >= 0),
  ordered_at timestamptz NOT NULL,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, external_id)
);
CREATE INDEX orders_brand_time_idx ON sales.orders (tenant_id, brand_id, ordered_at);
SELECT app.enable_tenant_isolation('sales.orders');
GRANT SELECT, INSERT ON sales.orders TO whinmkt_app;

-- Down Migration

DROP SCHEMA sales CASCADE;
ALTER TABLE email.send_messages DROP COLUMN human_opened_at;
REVOKE UPDATE (send_message_id) ON email.provider_events FROM whinmkt_app;
DROP INDEX email.provider_events_message_idx;
ALTER TABLE email.provider_events DROP COLUMN send_message_id;
ALTER TABLE email.provider_events DROP COLUMN machine_open;
DROP TABLE email.link_clicks;
DROP TABLE email.send_links;
