-- Up Migration

-- M09-04, M09-02, M09-03: journeys and automation, wave 1 (the engine, triggers and actions).
-- A journey has versions (its trigger, steps as nodes and edges with canvas positions, goal and
-- re-entry rule); editing a live journey makes a new version and running enrolments stay on theirs.
-- Events reach the engine through an outbox (journeys.events) filled by triggers on the tables
-- where the other modules already record what happened, in the same transaction (durable, once per
-- source id). Enrolments and their steps live in the database: steps are claimed with FOR UPDATE
-- SKIP LOCKED, retried with back-off, and each (enrolment, step) runs at most once.

CREATE SCHEMA journeys;
GRANT USAGE ON SCHEMA journeys TO whinmkt_app;

-- ------------------------------------------------------------------ company settings (WD-95, WD-99)
CREATE TABLE journeys.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- Frequency cap across journeys: at most this many marketing messages per contact in the window.
  cap_messages integer NOT NULL DEFAULT 3 CHECK (cap_messages BETWEEN 1 AND 50),
  cap_days integer NOT NULL DEFAULT 7 CHECK (cap_days BETWEEN 1 AND 90),
  -- "Call a webhook" may only reach these hosts (lower case, "host" or "host:port").
  webhook_hosts text[] NOT NULL DEFAULT '{}' CHECK (cardinality(webhook_hosts) <= 20),
  -- Webhook calls are signed (HMAC-SHA256, Whinora-Signature) with this company secret, sealed.
  webhook_secret_sealed text,
  webhook_secret_last4 text CHECK (length(webhook_secret_last4) <= 4),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '' CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('journeys.settings');
GRANT SELECT, INSERT, UPDATE ON journeys.settings TO whinmkt_app;

-- ------------------------------------------------------------------ journeys and versions
CREATE TABLE journeys.journeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  -- draft → live ⇄ paused → stopped.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'stopped')),
  -- The newest version (being edited while draft) and the version new contacts enter (live).
  latest_version integer NOT NULL DEFAULT 1 CHECK (latest_version >= 1),
  live_version integer CHECK (live_version >= 1),
  -- The live version's trigger kind (what the outbox reader matches on).
  trigger_kind text CHECK (trigger_kind ~ '^[a-z_]{1,40}$'),
  -- Date triggers: the company's local day last checked.
  date_checked_on date,
  -- API enrolment (WD-100): the signing secret, sealed; only its last 4 are shown.
  api_secret_sealed text,
  api_secret_last4 text CHECK (length(api_secret_last4) <= 4),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  updated_by_name text NOT NULL DEFAULT '' CHECK (length(updated_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  paused_at timestamptz,
  stopped_at timestamptz,
  CHECK (status = 'draft' OR live_version IS NOT NULL)
);
CREATE INDEX journeys_live_idx ON journeys.journeys (tenant_id, status, trigger_kind);
SELECT app.enable_tenant_isolation('journeys.journeys');
-- The public API enrolment has no session: the journey id in the address (app.journey_api_id,
-- set only there) finds its company; the signature then proves the sender.
CREATE POLICY journeys_api_lookup ON journeys.journeys FOR SELECT
  USING (id = nullif(current_setting('app.journey_api_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON journeys.journeys TO whinmkt_app;

CREATE TABLE journeys.versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  version integer NOT NULL CHECK (version >= 1),
  -- { trigger, entry, goal, nodes: [{ id, type, position: {x, y}, config }], edges: [{ from, to, branch }] }
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND length(definition::text) <= 200000),
  published_at timestamptz,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (journey_id, version)
);
SELECT app.enable_tenant_isolation('journeys.versions');
GRANT SELECT, INSERT, UPDATE ON journeys.versions TO whinmkt_app;

-- ------------------------------------------------------------------ the event outbox (M09-02)
CREATE TABLE journeys.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- Where it came from and its id there: the same event is taken once (deduped).
  source text NOT NULL CHECK (source ~ '^[a-z_]{1,40}$'),
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (type ~ '^[a-z_]{1,40}$'),
  contact_id uuid,
  -- Email provider events name an address only; the reader finds the contact.
  email text CHECK (length(email) <= 254),
  data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object' AND length(data::text) <= 8000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (tenant_id, source, source_id)
);
CREATE INDEX events_queue_idx ON journeys.events (tenant_id, received_at) WHERE processed_at IS NULL;
CREATE INDEX events_contact_idx ON journeys.events (tenant_id, contact_id, type, occurred_at);
SELECT app.enable_tenant_isolation('journeys.events');
-- UPDATE: the reader marks events processed (and fills the contact it found).
GRANT SELECT, INSERT, UPDATE ON journeys.events TO whinmkt_app;

-- ------------------------------------------------------------------ enrolments and steps (M09-04)
CREATE TABLE journeys.enrolments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  -- The version the contact entered: it stays on it until the end (WD-94).
  version integer NOT NULL CHECK (version >= 1),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'goal_met', 'exited', 'stopped')),
  source text NOT NULL CHECK (source IN ('event', 'date', 'manual', 'api', 'sample')),
  event_id uuid REFERENCES journeys.events (id),
  current_node text CHECK (length(current_node) <= 40),
  exit_reason text CHECK (exit_reason ~ '^[a-z_]{1,60}$'),
  entered_by_name text NOT NULL DEFAULT '' CHECK (length(entered_by_name) <= 200),
  entered_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
-- One active enrolment per journey and contact: two triggers at once cannot enrol twice.
CREATE UNIQUE INDEX enrolments_active_idx ON journeys.enrolments (journey_id, contact_id) WHERE status = 'active';
CREATE INDEX enrolments_journey_idx ON journeys.enrolments (tenant_id, journey_id, status);
CREATE INDEX enrolments_contact_idx ON journeys.enrolments (tenant_id, contact_id, status);
SELECT app.enable_tenant_isolation('journeys.enrolments');
GRANT SELECT, INSERT, UPDATE ON journeys.enrolments TO whinmkt_app;

CREATE TABLE journeys.steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  enrolment_id uuid NOT NULL REFERENCES journeys.enrolments (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  version integer NOT NULL,
  node_id text NOT NULL CHECK (node_id ~ '^[a-z0-9_-]{1,40}$'),
  node_type text NOT NULL CHECK (node_type ~ '^[a-z_]{1,40}$'),
  -- pending (waiting for due_at) → running (claimed) → done | blocked | skipped | failed.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'blocked', 'skipped', 'failed')),
  due_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 20),
  claimed_at timestamptz,
  finished_at timestamptz,
  -- What happened, as a code (sent, branch_yes, frequency_cap, compliance:no_consent…) and details.
  outcome text CHECK (length(outcome) <= 200),
  detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object' AND length(detail::text) <= 8000),
  next_node text CHECK (length(next_node) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- One execution per (enrolment, step): a double tick or a retry never runs a step twice.
  UNIQUE (enrolment_id, node_id)
);
CREATE INDEX steps_due_idx ON journeys.steps (tenant_id, due_at) WHERE status = 'pending';
CREATE INDEX steps_running_idx ON journeys.steps (tenant_id, claimed_at) WHERE status = 'running';
CREATE INDEX steps_journey_idx ON journeys.steps (tenant_id, journey_id, node_id, status);
SELECT app.enable_tenant_isolation('journeys.steps');
GRANT SELECT, INSERT, UPDATE ON journeys.steps TO whinmkt_app;

-- What a trigger did with each event (M09-02 "trigger events logged"): one row per journey and event.
CREATE TABLE journeys.trigger_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  event_id uuid NOT NULL REFERENCES journeys.events (id),
  contact_id uuid,
  outcome text NOT NULL CHECK (outcome ~ '^[a-z_]{1,40}$'),
  enrolment_id uuid REFERENCES journeys.enrolments (id),
  version integer,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (journey_id, event_id)
);
CREATE INDEX trigger_log_journey_idx ON journeys.trigger_log (tenant_id, journey_id, at DESC);
SELECT app.enable_tenant_isolation('journeys.trigger_log');
GRANT SELECT, INSERT ON journeys.trigger_log TO whinmkt_app;

-- Messages journeys sent (or tried): the frequency cap counts these; one per step.
CREATE TABLE journeys.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  enrolment_id uuid NOT NULL REFERENCES journeys.enrolments (id),
  step_id uuid NOT NULL UNIQUE REFERENCES journeys.steps (id),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms', 'push')),
  category text NOT NULL CHECK (category ~ '^[a-z-]{1,40}$'),
  marketing boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('sending', 'sent', 'blocked', 'failed', 'skipped')),
  provider_message_id text CHECK (length(provider_message_id) <= 200),
  messaging_message_id uuid REFERENCES messaging.messages (id),
  template text CHECK (length(template) <= 200),
  reasons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array' AND length(reasons::text) <= 4000),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_cap_idx ON journeys.messages (tenant_id, contact_id, sent_at) WHERE status = 'sent' AND marketing;
CREATE INDEX messages_provider_idx ON journeys.messages (tenant_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
SELECT app.enable_tenant_isolation('journeys.messages');
GRANT SELECT, INSERT, UPDATE ON journeys.messages TO whinmkt_app;

-- "Add to an ad audience" (mock, WD-98): hashed identifiers only, never the address itself.
CREATE TABLE journeys.ad_audience_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  platform text NOT NULL CHECK (platform IN ('meta', 'google', 'linkedin')),
  audience text NOT NULL CHECK (length(btrim(audience)) BETWEEN 1 AND 80),
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  email_sha256 text CHECK (email_sha256 ~ '^[0-9a-f]{64}$'),
  phone_sha256 text CHECK (phone_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('added', 'removed')),
  journey_id uuid REFERENCES journeys.journeys (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, platform, audience, contact_id)
);
SELECT app.enable_tenant_isolation('journeys.ad_audience_members');
GRANT SELECT, INSERT, UPDATE ON journeys.ad_audience_members TO whinmkt_app;

-- "Call a webhook" (WD-99): every call, with its outcome; never the body's personal data.
CREATE TABLE journeys.webhook_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  journey_id uuid NOT NULL REFERENCES journeys.journeys (id),
  step_id uuid NOT NULL REFERENCES journeys.steps (id),
  host text NOT NULL CHECK (length(host) <= 260),
  path text NOT NULL CHECK (length(path) <= 500),
  status text NOT NULL CHECK (status IN ('captured', 'sent', 'failed', 'refused')),
  http_status integer,
  event_id text NOT NULL CHECK (length(event_id) <= 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('journeys.webhook_calls');
GRANT SELECT, INSERT ON journeys.webhook_calls TO whinmkt_app;

-- ------------------------------------------------------------------ the scheduler's company list
-- Only company ids leave this function.
CREATE FUNCTION journeys.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, journeys AS $$
  SELECT tenant_id FROM journeys.events WHERE processed_at IS NULL
  UNION SELECT tenant_id FROM journeys.steps WHERE status = 'pending' AND due_at <= at
  UNION SELECT tenant_id FROM journeys.steps WHERE status = 'running'
  UNION SELECT tenant_id FROM journeys.journeys WHERE status = 'live' AND trigger_kind = 'date'
$$;
REVOKE ALL ON FUNCTION journeys.companies_with_work(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION journeys.companies_with_work(timestamptz) TO whinmkt_app;

-- ------------------------------------------------------------------ the outbox writers (M09-02)
-- Called by the triggers below in the transaction that records what happened. Nothing is kept
-- for a company with no live or paused journey (no journey could use it).
CREATE FUNCTION journeys.capture(p_tenant uuid, p_source text, p_source_id text, p_type text, p_contact uuid, p_email text, p_data jsonb, p_at timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM journeys.journeys WHERE tenant_id = p_tenant AND status IN ('live', 'paused')) THEN
    INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, email, data, occurred_at)
    VALUES (p_tenant, p_source, p_source_id, p_type, p_contact, p_email, coalesce(p_data, '{}'::jsonb), coalesce(p_at, now()))
    ON CONFLICT (tenant_id, source, source_id) DO NOTHING;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION journeys.capture(uuid, text, text, text, uuid, text, jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION journeys.capture(uuid, text, text, text, uuid, text, jsonb, timestamptz) TO whinmkt_app;

-- Contact timeline: forms, page visits, purchases, segment joins, email opens / clicks.
CREATE FUNCTION journeys.from_contact_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kind text := CASE
    WHEN NEW.type IN ('form_submitted', 'page_visit', 'purchase', 'segment_joined') THEN NEW.type
    WHEN NEW.type = 'message_opened' AND NEW.channel = 'email' THEN 'email_opened'
    WHEN NEW.type = 'message_clicked' AND NEW.channel = 'email' THEN 'email_clicked'
    ELSE NULL END;
BEGIN
  IF kind IS NOT NULL THEN
    PERFORM journeys.capture(NEW.tenant_id, 'contact_event', NEW.id::text, kind, NEW.contact_id, NULL,
      jsonb_build_object('summary', NEW.summary, 'source', NEW.source, 'amount', NEW.amount::text, 'currency', NEW.currency), NEW.occurred_at);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER events_to_journeys AFTER INSERT ON contacts.events FOR EACH ROW EXECUTE FUNCTION journeys.from_contact_event();

-- Lead score changes (M08-04).
CREATE FUNCTION journeys.from_score() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM journeys.capture(NEW.tenant_id, 'score', NEW.id::text, 'score_changed', NEW.contact_id, NULL,
    jsonb_build_object('before', NEW.score_before, 'after', NEW.score_after, 'modelId', NEW.model_id), NEW.occurred_at);
  RETURN NEW;
END
$$;
CREATE TRIGGER history_to_journeys AFTER INSERT ON scoring.history FOR EACH ROW EXECUTE FUNCTION journeys.from_score();

-- Lead stage / status changes on the built-in pipeline (M08-05), whoever made them (a person, the CRM).
CREATE FUNCTION journeys.from_lead() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'lead' AND NEW.contact_id IS NOT NULL AND (NEW.stage IS DISTINCT FROM OLD.stage OR NEW.status IS DISTINCT FROM OLD.status) THEN
    PERFORM journeys.capture(NEW.tenant_id, 'lead', gen_random_uuid()::text, 'lead_stage_changed', NEW.contact_id, NULL,
      jsonb_build_object('leadId', NEW.id, 'stage', NEW.stage, 'status', NEW.status, 'fromStage', OLD.stage, 'fromStatus', OLD.status), now());
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER records_to_journeys AFTER UPDATE OF stage, status ON pipeline.records FOR EACH ROW EXECUTE FUNCTION journeys.from_lead();

-- Email provider events: opened (by a person, not a machine) and clicked.
CREATE FUNCTION journeys.from_email_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.type = 'clicked' OR (NEW.type = 'opened' AND NOT NEW.machine_open) THEN
    PERFORM journeys.capture(NEW.tenant_id, 'email_event', NEW.id::text, 'email_' || NEW.type, NULL, NEW.email,
      jsonb_build_object('messageId', NEW.message_id), coalesce(NEW.occurred_at, NEW.received_at));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER provider_events_to_journeys AFTER INSERT ON email.provider_events FOR EACH ROW EXECUTE FUNCTION journeys.from_email_event();

-- WhatsApp: a message read by the person.
CREATE FUNCTION journeys.from_message_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NEW.status = 'read' AND OLD.status IS DISTINCT FROM 'read' AND NEW.contact_id IS NOT NULL THEN
    PERFORM journeys.capture(NEW.tenant_id, 'whatsapp_read', NEW.id::text, 'whatsapp_read', NEW.contact_id, NULL, jsonb_build_object('messageId', NEW.id), now());
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER messages_to_journeys AFTER UPDATE OF status ON messaging.messages FOR EACH ROW EXECUTE FUNCTION journeys.from_message_status();

-- WhatsApp / SMS replies: a button press counts as a click, anything else as a reply (STOP / START are not).
CREATE FUNCTION journeys.from_inbound() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.contact_id IS NOT NULL AND NEW.keyword IS NULL THEN
    PERFORM journeys.capture(NEW.tenant_id, 'inbound', NEW.id::text, NEW.channel || CASE WHEN NEW.kind = 'button' THEN '_clicked' ELSE '_replied' END, NEW.contact_id, NULL,
      jsonb_build_object('brandId', NEW.brand_id, 'kind', NEW.kind), NEW.received_at);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER inbound_to_journeys AFTER INSERT ON messaging.inbound_messages FOR EACH ROW EXECUTE FUNCTION journeys.from_inbound();

-- WHIN-Finance purchases and WHIN-CRM deal stages (signed webhooks, mock or live; ADR-0002: optional).
CREATE FUNCTION journeys.from_integration() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'ignored' AND ((NEW.system = 'finance' AND NEW.event_type IN ('invoice.posted', 'payment_link.paid')) OR (NEW.system = 'crm' AND NEW.event_type = 'deal.stage_changed')) THEN
    PERFORM journeys.capture(NEW.tenant_id, 'integration', NEW.system || ':' || NEW.event_id,
      CASE WHEN NEW.system = 'finance' THEN 'finance_purchase' ELSE 'crm_stage_changed' END, NULL, NULL,
      NEW.data || jsonb_build_object('eventType', NEW.event_type), coalesce(NEW.occurred_at, NEW.received_at));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER inbox_events_to_journeys AFTER INSERT ON integrations.inbox_events FOR EACH ROW EXECUTE FUNCTION journeys.from_integration();

-- Down Migration

DROP TRIGGER inbox_events_to_journeys ON integrations.inbox_events;
DROP TRIGGER inbound_to_journeys ON messaging.inbound_messages;
DROP TRIGGER messages_to_journeys ON messaging.messages;
DROP TRIGGER provider_events_to_journeys ON email.provider_events;
DROP TRIGGER records_to_journeys ON pipeline.records;
DROP TRIGGER history_to_journeys ON scoring.history;
DROP TRIGGER events_to_journeys ON contacts.events;
DROP SCHEMA journeys CASCADE;
