-- Up Migration

-- M20-01: the company's Live sending switch (Owner only, off by default; pilot sites refuse it). While
-- it is off no live provider of any channel is called. The channels schema holds the company-wide
-- send settings of M20 (the Send Governor's rules follow in M20-11).
CREATE SCHEMA channels;
GRANT USAGE ON SCHEMA channels TO whinmkt_app;

CREATE TABLE channels.company_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  live_sending boolean NOT NULL DEFAULT false,
  live_changed_by uuid,
  live_changed_by_name text CHECK (length(live_changed_by_name) <= 200),
  live_changed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('channels.company_settings');
GRANT SELECT, INSERT, UPDATE ON channels.company_settings TO whinmkt_app;

-- Resend as an email provider.
ALTER TABLE email.provider_configs DROP CONSTRAINT provider_configs_provider_check;
ALTER TABLE email.provider_configs ADD CONSTRAINT provider_configs_provider_check CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp', 'resend'));
ALTER TABLE email.provider_events DROP CONSTRAINT provider_events_provider_check;
ALTER TABLE email.provider_events ADD CONSTRAINT provider_events_provider_check CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp', 'resend'));

-- Message statuses on the timeline reach the event log as <channel>.<status> (email.bounced,
-- whatsapp.read, rcs.replied, mail.returned…), the way sent / delivered / opened / clicked already do.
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
    -- M20: every other message status (failed, read, replied, bounced, complained, returned…) as <channel>.<status>.
    WHEN 'call_completed' THEN 'voice.completed'
    ELSE CASE WHEN NEW.type LIKE 'message\_%' THEN coalesce(NEW.channel, 'message') || '.' || substr(NEW.type, 9) ELSE 'contact.' || NEW.type END END;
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
ALTER TABLE email.provider_events DROP CONSTRAINT provider_events_provider_check;
ALTER TABLE email.provider_events ADD CONSTRAINT provider_events_provider_check CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp'));
ALTER TABLE email.provider_configs DROP CONSTRAINT provider_configs_provider_check;
ALTER TABLE email.provider_configs ADD CONSTRAINT provider_configs_provider_check CHECK (provider IN ('mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp'));
DROP TABLE channels.company_settings;
DROP SCHEMA channels;
