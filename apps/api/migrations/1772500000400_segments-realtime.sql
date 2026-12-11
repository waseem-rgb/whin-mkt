-- Up Migration

-- M21-06: real-time segments. A segment whose rules have a minute window ("viewed /pricing in the
-- last 10 minutes") is marked real-time: people join within seconds of the qualifying event and
-- leave when the window passes (WD-255).
ALTER TABLE segments.segments ADD COLUMN realtime boolean NOT NULL DEFAULT false;
CREATE INDEX segments_realtime_idx ON segments.segments (tenant_id) WHERE realtime AND status = 'active' AND kind = 'segment';

-- Every join and leave of a real-time segment, with the time from the qualifying event to the
-- membership (joins). Kept 7 days for the segment page's figures.
CREATE TABLE segments.realtime_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  segment_id uuid NOT NULL REFERENCES segments.segments (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  kind text NOT NULL CHECK (kind IN ('entered', 'left')),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  latency_ms integer CHECK (latency_ms >= 0)
);
SELECT app.enable_tenant_isolation('segments.realtime_moves');
CREATE INDEX realtime_moves_segment_idx ON segments.realtime_moves (segment_id, at DESC);
CREATE INDEX realtime_moves_at_idx ON segments.realtime_moves (at);
GRANT SELECT, INSERT, DELETE ON segments.realtime_moves TO whinmkt_app;

-- Companies with at least one active real-time segment (the 15-second expiry check).
CREATE FUNCTION segments.companies_with_realtime() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, segments AS $$
  SELECT DISTINCT tenant_id FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND realtime
$$;
REVOKE ALL ON FUNCTION segments.companies_with_realtime() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION segments.companies_with_realtime() TO whinmkt_app;

-- Recent activity by time (a real-time segment's "did … in the last N minutes").
CREATE INDEX events_recent_idx ON contacts.events (tenant_id, occurred_at DESC) WHERE type IN ('page_view', 'page_visit', 'site_event');

-- Joining and leaving a segment are published as segment.entered / segment.left (journeys and
-- other subscribers start on them); everything else as before.
CREATE OR REPLACE FUNCTION eventlog.from_contact_event() RETURNS trigger LANGUAGE plpgsql AS $$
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
    WHEN 'segment_joined' THEN 'segment.entered'
    WHEN 'segment_left' THEN 'segment.left'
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

-- Down Migration
CREATE OR REPLACE FUNCTION eventlog.from_contact_event() RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP INDEX contacts.events_recent_idx;
DROP FUNCTION segments.companies_with_realtime();
DROP TABLE segments.realtime_moves;
DROP INDEX segments.segments_realtime_idx;
ALTER TABLE segments.segments DROP COLUMN realtime;
