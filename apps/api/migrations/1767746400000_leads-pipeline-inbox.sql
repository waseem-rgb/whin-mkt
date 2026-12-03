-- Up Migration

-- M08-05 (MQL → SQL hand-off on the built-in pipeline, WHIN-CRM when linked) and M08-09 (one lead
-- inbox with instant auto-reply). pipeline.records stays THE lead record (ADR-0002, WD-56): it gets
-- its stage (new → MQL → SQL), the sales answer (accepted / rejected), reasons, the SLA timer, the
-- auto-reply result, the AI summaries and what the source told us (need, budget, urgency).

-- ------------------------------------------------------------------ the lead
-- "rejected" joins the closed statuses: sales sent the lead back with a reason (a new enquiry makes
-- a new lead). Open leads stay new / working / qualified.
ALTER TABLE pipeline.records DROP CONSTRAINT records_status_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_status_check CHECK (status IN ('new', 'working', 'qualified', 'won', 'lost', 'rejected', 'open', 'done'));
ALTER TABLE pipeline.records DROP CONSTRAINT records_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_check CHECK ((kind = 'lead' AND status IN ('new', 'working', 'qualified', 'won', 'lost', 'rejected')) OR (kind = 'task' AND status IN ('open', 'done')));
-- "none": the source gave no basis to contact the person at all (no auto-reply, no marketing).
ALTER TABLE pipeline.records DROP CONSTRAINT records_consent_basis_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_consent_basis_check CHECK (consent_basis IN ('consent', 'consent_pending', 'service_reply_only', 'none'));
ALTER TABLE pipeline.records
  -- new → mql (score threshold) → sql (handed to sales).
  ADD COLUMN stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'mql', 'sql')),
  -- Sales' answer to an SQL: pending until the sales owner (or the CRM) accepts or rejects it.
  ADD COLUMN sales_status text CHECK (sales_status IN ('pending', 'accepted', 'rejected')),
  ADD COLUMN status_reason text CHECK (length(status_reason) <= 300),
  ADD COLUMN sql_at timestamptz,
  ADD COLUMN accepted_at timestamptz,
  ADD COLUMN handed_by_name text CHECK (length(handed_by_name) <= 200),
  ADD COLUMN assigned_at timestamptz,
  -- The first logged contact (a reply sent, a call logged, a status change by a person).
  ADD COLUMN contacted_at timestamptz,
  -- SLA: when the owner must have contacted the lead; when the alert was raised (once).
  ADD COLUMN sla_due_at timestamptz,
  ADD COLUMN sla_alerted_at timestamptz,
  ADD COLUMN sla_request_id uuid,
  -- WHIN-CRM: the last status the CRM sent and when we last pushed the lead there.
  ADD COLUMN crm_status text CHECK (length(crm_status) <= 40),
  ADD COLUMN crm_synced_at timestamptz,
  ADD COLUMN crm_error text CHECK (length(crm_error) <= 100),
  -- What the source told us about the enquiry (personal data: masked without contacts:view).
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 4000),
  -- The auto-reply: queued at (due) → its result { status, channel, template, reasons, at }.
  ADD COLUMN auto_reply_due_at timestamptz,
  ADD COLUMN auto_reply jsonb CHECK (auto_reply IS NULL OR (jsonb_typeof(auto_reply) = 'object' AND length(auto_reply::text) <= 4000)),
  -- The Lead agent's texts, cached per language: { "en": { text, at, basis } }.
  ADD COLUMN ai_summary jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(ai_summary) = 'object' AND length(ai_summary::text) <= 20000),
  ADD COLUMN ai_line jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(ai_line) = 'object' AND length(ai_line::text) <= 6000),
  ADD COLUMN channel text CHECK (channel IN ('email', 'whatsapp', 'sms'));
UPDATE pipeline.records SET stage = 'mql' WHERE kind = 'lead' AND mql_at IS NOT NULL;
UPDATE pipeline.records SET stage = 'sql', sales_status = 'accepted', sql_at = created_at, accepted_at = created_at WHERE kind = 'lead' AND system = 'crm';
CREATE INDEX records_lead_inbox_idx ON pipeline.records (tenant_id, created_at DESC) WHERE kind = 'lead';
CREATE INDEX records_sla_idx ON pipeline.records (sla_due_at) WHERE kind = 'lead' AND contacted_at IS NULL AND sla_alerted_at IS NULL AND sla_due_at IS NOT NULL;
CREATE INDEX records_auto_reply_idx ON pipeline.records (auto_reply_due_at) WHERE kind = 'lead' AND auto_reply IS NULL AND auto_reply_due_at IS NOT NULL;
CREATE INDEX records_crm_id_idx ON pipeline.records (tenant_id, crm_id) WHERE crm_id IS NOT NULL;

-- Every step of a lead (stage, status, owner, contact logged, CRM, auto-reply): its timeline.
CREATE TABLE pipeline.lead_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  lead_id uuid NOT NULL REFERENCES pipeline.records (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type ~ '^[a-z][a-z_]{0,39}$'),
  -- Codes and ids only (stage, status, reason code, owner name); never a message body.
  data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object' AND length(data::text) <= 2000),
  actor_name text CHECK (length(actor_name) <= 200),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_events_lead_idx ON pipeline.lead_events (tenant_id, lead_id, seq DESC);
SELECT app.enable_tenant_isolation('pipeline.lead_events');
GRANT SELECT, INSERT, UPDATE ON pipeline.lead_events TO whinmkt_app;

-- ------------------------------------------------------------------ pipeline settings
-- One row per company: owner rules (JSON, checked by pipeline-rules.ts), the fallback owner, the
-- round-robin position, SLA hours, the automatic hand-off at the MQL threshold.
CREATE TABLE pipeline.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  owner_rules jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(owner_rules) = 'array' AND length(owner_rules::text) <= 20000),
  fallback_owner_id uuid REFERENCES identity.users (id),
  -- Round robin: how many leads each rule has handed out (its next person = count mod members).
  round_robin jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(round_robin) = 'object'),
  -- { "default": 24, "stage": { "new": 4, "mql": 24, "sql": 8 }, "source": { "webhook": 1 } }
  sla jsonb NOT NULL DEFAULT '{"default": 24}' CHECK (jsonb_typeof(sla) = 'object' AND length(sla::text) <= 4000),
  -- { "enabled": true, "conditions": [{ "field": "source", "values": ["form"] }] }
  auto_handoff jsonb NOT NULL DEFAULT '{"enabled": false, "conditions": []}' CHECK (jsonb_typeof(auto_handoff) = 'object' AND length(auto_handoff::text) <= 4000),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('pipeline.settings');
GRANT SELECT, INSERT, UPDATE ON pipeline.settings TO whinmkt_app;

-- ------------------------------------------------------------------ lead sources
CREATE SCHEMA leads;
GRANT USAGE ON SCHEMA leads TO whinmkt_app;

-- A brand's inbound lead source: a generic signed webhook, Zapier or Make (the same signed webhook
-- with an API key). The signing secret is sealed (only its last 4 shown); the API key is kept only
-- as a keyed hash. `mapping` names which payload field fills which lead field.
CREATE TABLE leads.sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  kind text NOT NULL CHECK (kind IN ('webhook', 'zapier', 'make')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  secret_sealed text NOT NULL,
  secret_last4 text NOT NULL CHECK (length(secret_last4) = 4),
  api_key_hash text,
  api_key_last4 text CHECK (length(api_key_last4) = 4),
  mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mapping) = 'object' AND length(mapping::text) <= 4000),
  -- What a lead from this source may get when its payload says nothing: service reply only.
  default_basis text NOT NULL DEFAULT 'service_reply_only' CHECK (default_basis IN ('service_reply_only', 'none')),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  received integer NOT NULL DEFAULT 0,
  last_received_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'webhook') = (api_key_hash IS NULL))
);
CREATE INDEX sources_brand_idx ON leads.sources (tenant_id, brand_id);
SELECT app.enable_tenant_isolation('leads.sources');
-- The public webhook has no session: the source id in the address (app.lead_source_id, set only
-- there) finds its company; the signature then proves the sender.
CREATE POLICY sources_webhook_lookup ON leads.sources FOR SELECT
  USING (id = nullif(current_setting('app.lead_source_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON leads.sources TO whinmkt_app;

-- One row per delivery key: the same call twice makes one lead.
CREATE TABLE leads.source_deliveries (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  source_id uuid NOT NULL REFERENCES leads.sources (id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  lead_id uuid REFERENCES pipeline.records (id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (outcome IN ('created', 'updated', 'repeat', 'held_erased')),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, idempotency_key)
);
SELECT app.enable_tenant_isolation('leads.source_deliveries');
GRANT SELECT, INSERT ON leads.source_deliveries TO whinmkt_app;

-- The auto-reply a brand sends by channel and consent basis: an approved template (email: a
-- content template; WhatsApp: a template name + language at Meta; SMS: a content template with
-- its DLT id). Service-reply-only leads get only a service / transactional template (WD-67).
CREATE TABLE leads.auto_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms')),
  basis text NOT NULL CHECK (basis IN ('consent', 'service_reply_only')),
  template_id uuid REFERENCES content.items (id),
  whatsapp_template text CHECK (length(whatsapp_template) <= 512),
  whatsapp_language text CHECK (length(whatsapp_language) <= 10),
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, brand_id, channel, basis),
  CHECK (template_id IS NOT NULL OR whatsapp_template IS NOT NULL)
);
SELECT app.enable_tenant_isolation('leads.auto_replies');
GRANT SELECT, INSERT, UPDATE, DELETE ON leads.auto_replies TO whinmkt_app;

-- A brand lets WhatsApp messages from new people become leads (M08-09; click-to-WhatsApp later).
ALTER TABLE tenant.brands ADD COLUMN whatsapp_leads boolean NOT NULL DEFAULT false;

-- The jobs (SLA alerts, queued auto-replies) run for every company with due work.
CREATE FUNCTION pipeline.companies_with_due_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pipeline AS $$
  SELECT DISTINCT tenant_id FROM pipeline.records
   WHERE kind = 'lead' AND (
     (contacted_at IS NULL AND sla_alerted_at IS NULL AND sla_due_at <= at AND status IN ('new', 'working', 'qualified'))
     OR (auto_reply IS NULL AND auto_reply_due_at <= at))
$$;
REVOKE ALL ON FUNCTION pipeline.companies_with_due_work(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pipeline.companies_with_due_work(timestamptz) TO whinmkt_app;

-- SQLs waiting to be created or updated in WHIN-CRM (only companies whose CRM link is connected).
CREATE FUNCTION pipeline.companies_with_crm_work() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pipeline, integrations AS $$
  SELECT DISTINCT r.tenant_id FROM pipeline.records r
    JOIN integrations.connections c ON c.tenant_id = r.tenant_id AND c.system = 'crm' AND c.status = 'connected'
   WHERE r.kind = 'lead' AND r.stage = 'sql' AND r.crm_synced_at IS NULL AND r.crm_error IS NULL AND r.contact_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION pipeline.companies_with_crm_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pipeline.companies_with_crm_work() TO whinmkt_app;

-- A consent sent by a signed lead webhook (Zapier, Make, the brand's own site) is its own source.
ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in', 'lead_webhook'));

-- Down Migration

ALTER TABLE contacts.consent_records DROP CONSTRAINT consent_records_source_check;
ALTER TABLE contacts.consent_records ADD CONSTRAINT consent_records_source_check
  CHECK (source IN ('form', 'import', 'api', 'preference_centre', 'stop_keyword', 'manual', 'crm', 'email_provider', 'list_unsubscribe', 'push_prompt', 'push_double_opt_in', 'form_double_opt_in')) NOT VALID;
DROP FUNCTION pipeline.companies_with_crm_work();
DROP FUNCTION pipeline.companies_with_due_work(timestamptz);
ALTER TABLE tenant.brands DROP COLUMN whatsapp_leads;
DROP SCHEMA leads CASCADE;
DROP TABLE pipeline.settings;
DROP TABLE pipeline.lead_events;
DROP INDEX pipeline.records_crm_id_idx;
DROP INDEX pipeline.records_auto_reply_idx;
DROP INDEX pipeline.records_sla_idx;
DROP INDEX pipeline.records_lead_inbox_idx;
ALTER TABLE pipeline.records DROP COLUMN stage, DROP COLUMN sales_status, DROP COLUMN status_reason, DROP COLUMN sql_at, DROP COLUMN accepted_at,
  DROP COLUMN handed_by_name, DROP COLUMN assigned_at, DROP COLUMN contacted_at, DROP COLUMN sla_due_at, DROP COLUMN sla_alerted_at, DROP COLUMN sla_request_id,
  DROP COLUMN crm_status, DROP COLUMN crm_synced_at, DROP COLUMN crm_error, DROP COLUMN details, DROP COLUMN auto_reply_due_at, DROP COLUMN auto_reply,
  DROP COLUMN ai_summary, DROP COLUMN ai_line, DROP COLUMN channel;
ALTER TABLE pipeline.records DROP CONSTRAINT records_consent_basis_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_consent_basis_check CHECK (consent_basis IN ('consent', 'consent_pending', 'service_reply_only')) NOT VALID;
ALTER TABLE pipeline.records DROP CONSTRAINT records_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_check CHECK ((kind = 'lead' AND status IN ('new', 'working', 'qualified', 'won', 'lost')) OR (kind = 'task' AND status IN ('open', 'done'))) NOT VALID;
ALTER TABLE pipeline.records DROP CONSTRAINT records_status_check;
ALTER TABLE pipeline.records ADD CONSTRAINT records_status_check CHECK (status IN ('new', 'working', 'qualified', 'won', 'lost', 'open', 'done')) NOT VALID;
