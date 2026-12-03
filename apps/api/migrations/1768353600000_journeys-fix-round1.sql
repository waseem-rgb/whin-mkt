-- Up Migration
-- M09 fix round 1 (system test):
-- 1. journeys.messages: "waiting" (a WhatsApp / SMS message that waits for the promotional window:
--    not sent, not counted by the frequency cap, sent at the opening; MF-1) and "interrupted" (a
--    message whose send was cut off by a stopped process: it may have gone out, never sent again; CW-3).
-- 2. journeys.events.brand_id: the brand an event belongs to (an email opened from that brand's
--    sender, a WhatsApp read or reply on that brand's number, that brand's form, page or segment).
--    Branches and goals count only the journey's brand's events, plus events of no brand (purchases;
--    WHIN-Finance and WHIN-CRM events, which are the company's) (CW-8).
-- 3. journeys.step_effects: notify, create task and webhook steps write a row per step execution
--    before they act, so a step interrupted by a crash is never acted on twice (CW-3).
-- 4. Withdrawing "profiling" consent takes the contact out of every mock ad audience at once (CW-9).

ALTER TABLE journeys.messages DROP CONSTRAINT messages_status_check;
ALTER TABLE journeys.messages ADD CONSTRAINT messages_status_check CHECK (status IN ('sending', 'sent', 'blocked', 'failed', 'skipped', 'waiting', 'interrupted'));

ALTER TABLE journeys.events ADD COLUMN brand_id uuid;

CREATE OR REPLACE FUNCTION journeys.capture(p_tenant uuid, p_source text, p_source_id text, p_type text, p_contact uuid, p_email text, p_data jsonb, p_at timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM journeys.journeys WHERE tenant_id = p_tenant AND status IN ('live', 'paused')) THEN
    INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, email, data, occurred_at, brand_id)
    VALUES (p_tenant, p_source, p_source_id, p_type, p_contact, p_email, coalesce(p_data, '{}'::jsonb), coalesce(p_at, now()),
            CASE WHEN p_data->>'brandId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p_data->>'brandId')::uuid END)
    ON CONFLICT (tenant_id, source, source_id) DO NOTHING;
  END IF;
END
$$;

-- The brand of a timeline event: its form's, page's or segment's, else the one it names.
CREATE OR REPLACE FUNCTION journeys.from_contact_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kind text := CASE
    WHEN NEW.type IN ('form_submitted', 'page_visit', 'purchase', 'segment_joined') THEN NEW.type
    WHEN NEW.type = 'message_opened' AND NEW.channel = 'email' THEN 'email_opened'
    WHEN NEW.type = 'message_clicked' AND NEW.channel = 'email' THEN 'email_clicked'
    ELSE NULL END;
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  brand uuid;
BEGIN
  IF kind IS NOT NULL THEN
    IF kind = 'form_submitted' AND NEW.summary->>'formId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM forms.forms WHERE id = (NEW.summary->>'formId')::uuid;
    ELSIF kind = 'page_visit' AND NEW.summary->>'pageId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM pages.pages WHERE id = (NEW.summary->>'pageId')::uuid;
    ELSIF kind = 'segment_joined' AND NEW.summary->>'segmentId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM segments.segments WHERE id = (NEW.summary->>'segmentId')::uuid;
    ELSIF kind <> 'purchase' AND NEW.summary->>'brandId' ~ uuid_re THEN
      brand := (NEW.summary->>'brandId')::uuid;
    END IF;
    PERFORM journeys.capture(NEW.tenant_id, 'contact_event', NEW.id::text, kind, NEW.contact_id, NULL,
      jsonb_build_object('summary', NEW.summary, 'source', NEW.source, 'amount', NEW.amount::text, 'currency', NEW.currency, 'brandId', brand), NEW.occurred_at);
  END IF;
  RETURN NEW;
END
$$;

-- Email opens and clicks: the brand of the sender set-up the email went through.
CREATE OR REPLACE FUNCTION journeys.from_email_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  brand uuid;
BEGIN
  IF NEW.type = 'clicked' OR (NEW.type = 'opened' AND NOT NEW.machine_open) THEN
    SELECT brand_id INTO brand FROM email.provider_configs WHERE id = NEW.config_id;
    PERFORM journeys.capture(NEW.tenant_id, 'email_event', NEW.id::text, 'email_' || NEW.type, NULL, NEW.email,
      jsonb_build_object('messageId', NEW.message_id, 'brandId', brand), coalesce(NEW.occurred_at, NEW.received_at));
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION journeys.from_message_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NEW.status = 'read' AND OLD.status IS DISTINCT FROM 'read' AND NEW.contact_id IS NOT NULL THEN
    PERFORM journeys.capture(NEW.tenant_id, 'whatsapp_read', NEW.id::text, 'whatsapp_read', NEW.contact_id, NULL, jsonb_build_object('messageId', NEW.id, 'brandId', NEW.brand_id), now());
  END IF;
  RETURN NEW;
END
$$;

-- Earlier events: the brand they name (WhatsApp replies and buttons carry it already).
UPDATE journeys.events SET brand_id = (data->>'brandId')::uuid
 WHERE brand_id IS NULL AND data->>'brandId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
CREATE INDEX events_contact_brand_idx ON journeys.events (tenant_id, contact_id, brand_id, occurred_at);

-- One row per execution of a notify, create task or webhook step, written before it acts.
CREATE TABLE journeys.step_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  step_id uuid NOT NULL UNIQUE REFERENCES journeys.steps (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('notify', 'create_task', 'webhook')),
  -- started (acting now) → done | failed (a passing failure: may be tried again). A row still
  -- "started" when the step runs again means the process stopped while acting: never again.
  status text NOT NULL CHECK (status IN ('started', 'done', 'failed')),
  ref text CHECK (length(ref) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('journeys.step_effects');
GRANT SELECT, INSERT, UPDATE ON journeys.step_effects TO whinmkt_app;

-- "Profiling" consent no longer given: out of every mock ad audience (hashes removed), whoever
-- recorded the change (a person, the preference centre, an import, the CRM).
CREATE FUNCTION journeys.audiences_follow_consent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.purpose = 'profiling'
     AND (SELECT status FROM contacts.consent_current WHERE contact_id = NEW.contact_id AND purpose = 'profiling') IS DISTINCT FROM 'given' THEN
    UPDATE journeys.ad_audience_members SET status = 'removed', email_sha256 = NULL, phone_sha256 = NULL, updated_at = now()
     WHERE tenant_id = NEW.tenant_id AND contact_id = NEW.contact_id AND status = 'added';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER consent_to_audiences AFTER INSERT ON contacts.consent_records FOR EACH ROW EXECUTE FUNCTION journeys.audiences_follow_consent();

-- Down Migration
DROP TRIGGER consent_to_audiences ON contacts.consent_records;
DROP FUNCTION journeys.audiences_follow_consent();
DROP TABLE journeys.step_effects;
DROP INDEX journeys.events_contact_brand_idx;
CREATE OR REPLACE FUNCTION journeys.from_message_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NEW.status = 'read' AND OLD.status IS DISTINCT FROM 'read' AND NEW.contact_id IS NOT NULL THEN
    PERFORM journeys.capture(NEW.tenant_id, 'whatsapp_read', NEW.id::text, 'whatsapp_read', NEW.contact_id, NULL, jsonb_build_object('messageId', NEW.id), now());
  END IF;
  RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION journeys.from_email_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.type = 'clicked' OR (NEW.type = 'opened' AND NOT NEW.machine_open) THEN
    PERFORM journeys.capture(NEW.tenant_id, 'email_event', NEW.id::text, 'email_' || NEW.type, NULL, NEW.email,
      jsonb_build_object('messageId', NEW.message_id), coalesce(NEW.occurred_at, NEW.received_at));
  END IF;
  RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION journeys.from_contact_event() RETURNS trigger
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
CREATE OR REPLACE FUNCTION journeys.capture(p_tenant uuid, p_source text, p_source_id text, p_type text, p_contact uuid, p_email text, p_data jsonb, p_at timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM journeys.journeys WHERE tenant_id = p_tenant AND status IN ('live', 'paused')) THEN
    INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, email, data, occurred_at)
    VALUES (p_tenant, p_source, p_source_id, p_type, p_contact, p_email, coalesce(p_data, '{}'::jsonb), coalesce(p_at, now()))
    ON CONFLICT (tenant_id, source, source_id) DO NOTHING;
  END IF;
END
$$;
ALTER TABLE journeys.events DROP COLUMN brand_id;
UPDATE journeys.messages SET status = 'failed' WHERE status IN ('waiting', 'interrupted');
ALTER TABLE journeys.messages DROP CONSTRAINT messages_status_check;
ALTER TABLE journeys.messages ADD CONSTRAINT messages_status_check CHECK (status IN ('sending', 'sent', 'blocked', 'failed', 'skipped'));
