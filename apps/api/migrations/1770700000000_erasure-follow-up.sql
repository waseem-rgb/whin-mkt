-- Up Migration

-- QA audit follow-up (QA-02, QA-21): erasure can clear every place that still held the person's
-- email or phone after QA-01.
-- 1. The API may replace the address on email provider events (delivered / opened / clicked history),
--    blank the caller number of missed calls and the address on orders.
-- 2. Missed calls and lead-qualifying runs may have no number (an erased person's).
-- 3. Opens and clicks stored for an erased address (kept as erased@erased.invalid by the API) reach
--    the journeys event log without any address.

GRANT UPDATE (email) ON email.provider_events TO whinmkt_app;
GRANT UPDATE (from_phone) ON leads.missed_calls TO whinmkt_app;
GRANT UPDATE (email) ON sales.orders TO whinmkt_app;
ALTER TABLE leads.missed_calls ALTER COLUMN from_phone DROP NOT NULL;
ALTER TABLE leads.qualifying_runs ALTER COLUMN phone DROP NOT NULL;

CREATE OR REPLACE FUNCTION journeys.from_email_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  brand uuid;
BEGIN
  IF NEW.type = 'clicked' OR (NEW.type = 'opened' AND NOT NEW.machine_open) THEN
    SELECT brand_id INTO brand FROM email.provider_configs WHERE id = NEW.config_id;
    PERFORM journeys.capture(NEW.tenant_id, 'email_event', NEW.id::text, 'email_' || NEW.type, NULL,
      CASE WHEN NEW.email LIKE '%@erased.invalid' THEN NULL ELSE NEW.email END,
      jsonb_build_object('messageId', NEW.message_id, 'brandId', brand), coalesce(NEW.occurred_at, NEW.received_at));
  END IF;
  RETURN NEW;
END
$$;

-- Down Migration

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
-- Erased rows have no number: they are removed before the NOT NULL comes back.
DELETE FROM leads.missed_calls WHERE from_phone IS NULL;
ALTER TABLE leads.missed_calls ALTER COLUMN from_phone SET NOT NULL;
DELETE FROM leads.qualifying_runs WHERE phone IS NULL;
ALTER TABLE leads.qualifying_runs ALTER COLUMN phone SET NOT NULL;
REVOKE UPDATE (email) ON sales.orders FROM whinmkt_app;
REVOKE UPDATE (from_phone) ON leads.missed_calls FROM whinmkt_app;
REVOKE UPDATE (email) ON email.provider_events FROM whinmkt_app;
