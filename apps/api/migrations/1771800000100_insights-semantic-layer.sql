-- Up Migration

-- M25-02: the semantic layer of Ask your data. The metric definitions live in code
-- (src/modules/insights/semantic-layer.ts); they read only these contact-free views: no name,
-- email, phone or free text of a person. The views run with the rights of the reader
-- (security_invoker), so row-level security of the tables under them still applies: a company
-- only ever sees its own rows.
CREATE SCHEMA insights;
GRANT USAGE ON SCHEMA insights TO whinmkt_app;

-- Leads (the M08-10 cohort's facts): stage flags as the lead ROI report counts them.
CREATE VIEW insights.leads WITH (security_invoker = true) AS
  SELECT r.id, r.brand_id, r.campaign_id, r.source, r.channel, r.stage, r.status, r.created_at, r.closed_at,
         (r.mql_at IS NOT NULL OR r.stage IN ('mql', 'sql')) AS mql,
         (r.sql_at IS NOT NULL OR r.stage = 'sql') AS sql,
         (r.status = 'won') AS won,
         r.won_amount, r.won_currency::text AS won_currency,
         c.country::text AS country
    FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id
   WHERE r.kind = 'lead';

-- Actual spend (not planned, not removed). A campaign with no brand counts for every brand.
CREATE VIEW insights.spend WITH (security_invoker = true) AS
  SELECT e.id, e.entry_date, e.amount, e.currency::text AS currency, e.channel, e.campaign_id, c.brand_id
    FROM spend.entries e LEFT JOIN campaigns.campaigns c ON c.id = e.campaign_id
   WHERE e.status = 'actual' AND NOT e.removed;

-- Email messages that were sent, with whether they were opened or clicked.
CREATE VIEW insights.email_messages WITH (security_invoker = true) AS
  SELECT m.id, m.brand_id, s.campaign_id, m.sent_at, (m.opened_at IS NOT NULL) AS opened, (m.clicked_at IS NOT NULL) AS clicked
    FROM email.send_messages m JOIN email.sends s ON s.id = m.send_id
   WHERE m.status = 'sent' AND m.sent_at IS NOT NULL;

-- WhatsApp campaign messages handed to the provider (sent, delivered or read).
CREATE VIEW insights.whatsapp_messages WITH (security_invoker = true) AS
  SELECT m.id, m.brand_id, m.campaign_id, m.created_at, m.status, (m.status = 'read') AS read
    FROM messaging.messages m
   WHERE m.channel = 'whatsapp' AND m.kind = 'campaign' AND m.status IN ('sent', 'delivered', 'read');

CREATE VIEW insights.campaigns WITH (security_invoker = true) AS
  SELECT c.id, c.brand_id, c.name, c.objective, c.status, c.starts_on, c.ends_on, c.budget, c.currency::text AS currency, c.lead_source
    FROM campaigns.campaigns c;

CREATE VIEW insights.brands WITH (security_invoker = true) AS
  SELECT b.id, b.name, b.status FROM tenant.brands b;

GRANT SELECT ON insights.leads, insights.spend, insights.email_messages, insights.whatsapp_messages, insights.campaigns, insights.brands TO whinmkt_app;

-- A company's own words for a metric ("enquiries" = leads), used when questions are read.
CREATE TABLE insights.metric_words (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  metric text NOT NULL CHECK (metric ~ '^[a-z_]{1,40}$'),
  word text NOT NULL CHECK (length(word) BETWEEN 2 AND 60),
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX metric_words_word_idx ON insights.metric_words (tenant_id, lower(word));
SELECT app.enable_tenant_isolation('insights.metric_words');
GRANT SELECT, INSERT, DELETE ON insights.metric_words TO whinmkt_app;

-- Down Migration
DROP SCHEMA insights CASCADE;
