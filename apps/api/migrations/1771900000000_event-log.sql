-- Up Migration

-- M19-03: the event log. Every customer action is written once, per company, to eventlog.events;
-- modules subscribe (eventlog.cursors keeps each subscriber's place per company) instead of each
-- polling its own tables. Append-only: rows are never changed, except that an erased person's
-- events lose their personal fields (properties, consent context), and rows past the company's
-- retention are deleted by eventlog.purge_old().
--
-- Order: each row records the transaction that wrote it (tx). A subscriber reads only rows whose
-- transaction has finished for every reader (tx below the oldest running transaction), in
-- (tx, seq) order, so a row that commits late is never skipped. Delivery is at least once.
CREATE SCHEMA eventlog;
GRANT USAGE ON SCHEMA eventlog TO whinmkt_app;

CREATE TABLE eventlog.events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id) ON DELETE CASCADE,
  tx xid8 NOT NULL DEFAULT pg_current_xact_id(),
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_.]{1,79}$'),
  contact_id uuid,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 60),
  -- The person's consent per purpose when it happened (e.g. {"email_marketing": "granted"}).
  consent jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('eventlog.events');
CREATE INDEX events_order_idx ON eventlog.events (tenant_id, tx, seq);
CREATE INDEX events_contact_idx ON eventlog.events (tenant_id, contact_id, seq) WHERE contact_id IS NOT NULL;
CREATE INDEX events_time_idx ON eventlog.events (tenant_id, recorded_at);
GRANT SELECT, INSERT ON eventlog.events TO whinmkt_app;
-- Erasure only: an erased person's events keep their name and time, not their details.
GRANT UPDATE (properties, consent) ON eventlog.events TO whinmkt_app;

CREATE FUNCTION eventlog.only_erase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.seq <> OLD.seq OR NEW.tenant_id <> OLD.tenant_id OR NEW.tx <> OLD.tx OR NEW.name <> OLD.name
     OR NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.source <> OLD.source OR NEW.occurred_at <> OLD.occurred_at
     OR NEW.recorded_at <> OLD.recorded_at OR NEW.properties <> '{"erased": true}'::jsonb OR NEW.consent <> '{}'::jsonb THEN
    RAISE EXCEPTION 'The event log is append-only (only erasure may blank an event).' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER events_only_erase BEFORE UPDATE ON eventlog.events FOR EACH ROW EXECUTE FUNCTION eventlog.only_erase();

-- Each subscriber's place per company, and its failures (a failing subscriber waits and retries
-- without holding up the others).
CREATE TABLE eventlog.cursors (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id) ON DELETE CASCADE,
  subscriber text NOT NULL CHECK (subscriber ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  last_tx xid8 NOT NULL DEFAULT '0'::xid8,
  last_seq bigint NOT NULL DEFAULT 0,
  delivered bigint NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  last_error text,
  retry_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subscriber)
);
SELECT app.enable_tenant_isolation('eventlog.cursors');
GRANT SELECT, INSERT, UPDATE ON eventlog.cursors TO whinmkt_app;

-- Publishing: one function for the API (EventLogService.publish) and the triggers below. The
-- consent context is the person's latest consent per purpose.
CREATE FUNCTION eventlog.publish(p_tenant uuid, p_name text, p_contact uuid, p_properties jsonb, p_source text, p_at timestamptz) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_consent jsonb := '{}'::jsonb;
  v_seq bigint;
BEGIN
  IF p_contact IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(purpose, status), '{}'::jsonb) INTO v_consent FROM (
      SELECT DISTINCT ON (purpose) purpose, status FROM contacts.consent_records
       WHERE tenant_id = p_tenant AND contact_id = p_contact ORDER BY purpose, occurred_at DESC, seq DESC) latest;
  END IF;
  INSERT INTO eventlog.events (tenant_id, name, contact_id, properties, source, consent, occurred_at)
  VALUES (p_tenant, p_name, p_contact, coalesce(p_properties, '{}'::jsonb), left(coalesce(nullif(p_source, ''), 'system'), 60), v_consent, coalesce(p_at, now()))
  RETURNING seq INTO v_seq;
  RETURN v_seq;
END
$$;
REVOKE ALL ON FUNCTION eventlog.publish(uuid, text, uuid, jsonb, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventlog.publish(uuid, text, uuid, jsonb, text, timestamptz) TO whinmkt_app;

-- The contact timeline (contacts.events) is where modules already record what a person did:
-- created, consent changed, form filled, lead received, messages sent / delivered / opened /
-- clicked, page viewed, purchase, event registration, survey answered… Each new row is published.
CREATE FUNCTION eventlog.from_contact_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_name text := CASE NEW.type
    WHEN 'created' THEN 'contact.created'
    WHEN 'consent_changed' THEN 'consent.changed'
    WHEN 'form_submitted' THEN 'form.submitted'
    WHEN 'lead_received' THEN 'lead.received'
    WHEN 'page_view' THEN 'page.viewed'
    WHEN 'page_visit' THEN 'page.viewed'
    WHEN 'purchase' THEN 'purchase.made'
    WHEN 'event_registered' THEN 'event.registered'
    WHEN 'survey_answered' THEN 'survey.answered'
    WHEN 'message_sent' THEN coalesce(NEW.channel, 'message') || '.sent'
    WHEN 'message_delivered' THEN coalesce(NEW.channel, 'message') || '.delivered'
    WHEN 'message_opened' THEN coalesce(NEW.channel, 'message') || '.opened'
    WHEN 'message_clicked' THEN coalesce(NEW.channel, 'message') || '.clicked'
    ELSE 'contact.' || NEW.type END;
BEGIN
  PERFORM eventlog.publish(NEW.tenant_id, regexp_replace(lower(v_name), '[^a-z0-9_.]', '_', 'g'), NEW.contact_id,
    jsonb_strip_nulls(jsonb_build_object('timelineEvent', NEW.id, 'type', NEW.type, 'channel', NEW.channel, 'summary', NEW.summary,
      'amount', NEW.amount::text, 'currency', NEW.currency)),
    NEW.source, NEW.occurred_at);
  RETURN NEW;
END
$$;
CREATE TRIGGER events_to_eventlog AFTER INSERT ON contacts.events FOR EACH ROW EXECUTE FUNCTION eventlog.from_contact_event();

-- A contact's details changed: the names of the fields only (never their values).
CREATE FUNCTION eventlog.from_contact_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_fields text[];
BEGIN
  SELECT array_agg(n.key ORDER BY n.key) INTO v_fields
    FROM jsonb_each(to_jsonb(NEW)) n JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
   WHERE n.value IS DISTINCT FROM o.value AND n.key NOT IN ('updated_at', 'updated_by', 'seq', 'crm_synced_at');
  IF v_fields IS NOT NULL THEN
    PERFORM eventlog.publish(NEW.tenant_id, CASE WHEN NEW.erased_at IS NOT NULL AND OLD.erased_at IS NULL THEN 'contact.erased' ELSE 'contact.changed' END,
      NEW.id, jsonb_build_object('fields', to_jsonb(v_fields)), 'contacts', now());
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER contacts_to_eventlog AFTER UPDATE ON contacts.contacts FOR EACH ROW EXECUTE FUNCTION eventlog.from_contact_change();

-- A lead was created (every intake path: forms, webhooks, ads, site, missed calls, by hand).
CREATE FUNCTION eventlog.from_lead() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'lead' THEN
    PERFORM eventlog.publish(NEW.tenant_id, 'lead.created', NEW.contact_id,
      jsonb_strip_nulls(jsonb_build_object('lead', NEW.id, 'source', NEW.source, 'brand', NEW.brand_id, 'campaign', NEW.campaign_id, 'form', NEW.form_id)), 'leads', NEW.created_at);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER records_to_eventlog AFTER INSERT ON pipeline.records FOR EACH ROW EXECUTE FUNCTION eventlog.from_lead();

-- Email provider events (delivered, opened, clicked, bounced, complained…), for the person sent to.
CREATE FUNCTION eventlog.from_email_provider() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_contact uuid;
BEGIN
  IF NEW.send_message_id IS NOT NULL THEN
    SELECT contact_id INTO v_contact FROM email.send_messages WHERE id = NEW.send_message_id;
  END IF;
  PERFORM eventlog.publish(NEW.tenant_id, 'email.provider_' || regexp_replace(lower(NEW.type), '[^a-z0-9_]', '_', 'g'), v_contact,
    jsonb_strip_nulls(jsonb_build_object('provider', NEW.provider, 'message', NEW.send_message_id, 'bounce', NEW.bounce, 'machineOpen', NEW.machine_open)),
    'email', coalesce(NEW.occurred_at, NEW.received_at));
  RETURN NEW;
END
$$;
CREATE TRIGGER provider_events_to_eventlog AFTER INSERT ON email.provider_events FOR EACH ROW EXECUTE FUNCTION eventlog.from_email_provider();

-- WhatsApp / SMS provider events (delivered, read, failed) for the message's person and channel.
CREATE FUNCTION eventlog.from_messaging_provider() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_contact uuid;
  v_channel text;
  v_message uuid;
BEGIN
  IF NEW.type NOT IN ('delivered', 'read', 'failed') THEN
    RETURN NEW;
  END IF;
  IF NEW.provider_message_id IS NOT NULL THEN
    SELECT id, contact_id, channel INTO v_message, v_contact, v_channel FROM messaging.messages
     WHERE tenant_id = NEW.tenant_id AND provider_message_id = NEW.provider_message_id ORDER BY created_at DESC LIMIT 1;
  END IF;
  PERFORM eventlog.publish(NEW.tenant_id, coalesce(v_channel, 'messaging') || '.' || NEW.type, v_contact,
    jsonb_strip_nulls(jsonb_build_object('provider', NEW.provider, 'message', v_message)), coalesce(v_channel, 'messaging'), coalesce(NEW.occurred_at, NEW.received_at));
  RETURN NEW;
END
$$;
CREATE TRIGGER provider_events_to_eventlog AFTER INSERT ON messaging.provider_events FOR EACH ROW EXECUTE FUNCTION eventlog.from_messaging_provider();

-- The delivery loop: companies where a subscriber has events after its place (finished
-- transactions only) and is not waiting to retry. Only company ids leave this function.
CREATE FUNCTION eventlog.companies_with_events(p_subscribers text[], p_at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, eventlog, pg_temp AS $$
  SELECT DISTINCT e.tenant_id
    FROM (SELECT tenant_id, max(tx) AS tx, max(seq) AS seq FROM eventlog.events
           WHERE tx < pg_snapshot_xmin(pg_current_snapshot()) GROUP BY tenant_id) e
    CROSS JOIN unnest(p_subscribers) s(name)
    LEFT JOIN eventlog.cursors c ON c.tenant_id = e.tenant_id AND c.subscriber = s.name
   WHERE c.tenant_id IS NULL
      OR ((e.tx, e.seq) > (c.last_tx, c.last_seq) AND (c.retry_at IS NULL OR c.retry_at <= p_at))
$$;
REVOKE ALL ON FUNCTION eventlog.companies_with_events(text[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventlog.companies_with_events(text[], timestamptz) TO whinmkt_app;

-- Retention: events older than each company's country-pack limit (days per country) go.
CREATE FUNCTION eventlog.purge_old(p_days jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eventlog, pg_temp AS $$
DECLARE
  v_removed bigint;
BEGIN
  DELETE FROM eventlog.events e USING tenant.companies c
   WHERE c.id = e.tenant_id AND p_days ? c.country
     AND e.recorded_at < now() - make_interval(days => (p_days ->> c.country)::int);
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END
$$;
REVOKE ALL ON FUNCTION eventlog.purge_old(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventlog.purge_old(jsonb) TO whinmkt_app;

-- Journeys read the contact timeline's events through the event log (subscriber "journeys"). The
-- capture logic moves into one function used by the subscriber and by the existing trigger, which
-- stays as the fast path (journeys.capture ignores the second copy of the same timeline event).
CREATE FUNCTION journeys.capture_contact_event(ev contacts.events) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  kind text := CASE
    WHEN ev.type IN ('form_submitted', 'page_visit', 'purchase', 'segment_joined') THEN ev.type
    WHEN ev.type = 'message_opened' AND ev.channel = 'email' THEN 'email_opened'
    WHEN ev.type = 'message_clicked' AND ev.channel = 'email' THEN 'email_clicked'
    WHEN ev.type = 'event_registered' AND ev.summary->>'status' = 'confirmed' THEN 'event_registered'
    WHEN ev.type = 'event_registered' AND ev.summary->>'status' = 'waitlisted' THEN 'event_waitlisted'
    WHEN ev.type = 'event_cancelled' THEN 'event_cancelled'
    WHEN ev.type IN ('event_attended', 'event_no_show') THEN ev.type
    ELSE NULL END;
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  brand uuid;
BEGIN
  IF kind IS NOT NULL THEN
    IF kind = 'form_submitted' AND ev.summary->>'formId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM forms.forms WHERE id = (ev.summary->>'formId')::uuid;
    ELSIF kind = 'page_visit' AND ev.summary->>'pageId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM pages.pages WHERE id = (ev.summary->>'pageId')::uuid;
    ELSIF kind = 'segment_joined' AND ev.summary->>'segmentId' ~ uuid_re THEN
      SELECT brand_id INTO brand FROM segments.segments WHERE id = (ev.summary->>'segmentId')::uuid;
    ELSIF kind <> 'purchase' AND ev.summary->>'brandId' ~ uuid_re THEN
      brand := (ev.summary->>'brandId')::uuid;
    END IF;
    PERFORM journeys.capture(ev.tenant_id, 'contact_event', ev.id::text, kind, ev.contact_id, NULL,
      jsonb_build_object('summary', ev.summary, 'source', ev.source, 'amount', ev.amount::text, 'currency', ev.currency, 'brandId', brand), ev.occurred_at);
  END IF;
END
$$;
REVOKE ALL ON FUNCTION journeys.capture_contact_event(contacts.events) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION journeys.capture_contact_event(contacts.events) TO whinmkt_app;

CREATE OR REPLACE FUNCTION journeys.from_contact_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM journeys.capture_contact_event(NEW);
  RETURN NEW;
END
$$;

-- Platform admins: each subscriber's progress over all companies (counts only).
CREATE FUNCTION eventlog.subscriber_health() RETURNS TABLE (subscriber text, companies bigint, delivered bigint, failing bigint, last_error text, last_delivery timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, eventlog, pg_temp AS $$
  SELECT c.subscriber, count(*), sum(c.delivered)::bigint, count(*) FILTER (WHERE c.failures > 0),
         (array_agg(c.last_error ORDER BY c.updated_at DESC) FILTER (WHERE c.last_error IS NOT NULL))[1], max(c.updated_at)
    FROM eventlog.cursors c GROUP BY c.subscriber ORDER BY c.subscriber
$$;
REVOKE ALL ON FUNCTION eventlog.subscriber_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventlog.subscriber_health() TO whinmkt_app;

-- Down Migration
DROP TRIGGER provider_events_to_eventlog ON messaging.provider_events;
DROP TRIGGER provider_events_to_eventlog ON email.provider_events;
DROP TRIGGER records_to_eventlog ON pipeline.records;
DROP TRIGGER contacts_to_eventlog ON contacts.contacts;
DROP TRIGGER events_to_eventlog ON contacts.events;
DROP SCHEMA eventlog CASCADE;
-- journeys.from_contact_event keeps calling journeys.capture_contact_event (harmless).
