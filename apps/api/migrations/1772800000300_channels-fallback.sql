-- Up Migration

-- M20-12: channel fallback. Per brand, ordered rules from one channel to another (WhatsApp → SMS,
-- RCS → SMS, …): when the first message failed, was not delivered within N minutes, or the person
-- cannot be reached on that channel, one fallback message goes (a job with an idempotency key),
-- through the Send Governor as the same touch and the Compliance guard. The chain is kept on the message.
CREATE TABLE channels.fallback_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 20),
  from_channel text NOT NULL CHECK (from_channel IN ('whatsapp', 'sms', 'rcs', 'push', 'email', 'voice')),
  to_channel text NOT NULL CHECK (to_channel IN ('whatsapp', 'sms', 'rcs', 'push', 'email', 'voice')),
  on_failed boolean NOT NULL DEFAULT true,
  -- Not delivered within this many minutes (null: do not wait for a delivery report).
  after_minutes integer CHECK (after_minutes BETWEEN 1 AND 1440),
  on_unreachable boolean NOT NULL DEFAULT true,
  -- SMS: per first-channel template name, the DLT template to use { "<template>": { "dltTemplateId", "text" } }.
  sms_templates jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sms_templates) = 'object'),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_channel <> to_channel),
  UNIQUE (tenant_id, brand_id, from_channel, to_channel)
);
SELECT app.enable_tenant_isolation('channels.fallback_rules');
GRANT SELECT, INSERT, UPDATE, DELETE ON channels.fallback_rules TO whinmkt_app;

-- The chain: a fallback message points at the message it stands in for (a WhatsApp / SMS message,
-- or from M20-05 a message of the other channels: no foreign key, the id is unique either way).
ALTER TABLE messaging.messages ADD COLUMN fallback_of uuid;
ALTER TABLE messaging.messages ADD COLUMN fallback_rule_id uuid;
-- The template the message went with (the fallback picks the SMS wording mapped to it).
ALTER TABLE messaging.messages ADD COLUMN template_name text CHECK (length(template_name) <= 512);
CREATE INDEX messages_fallback_of_idx ON messaging.messages (tenant_id, fallback_of) WHERE fallback_of IS NOT NULL;
-- Messages still "sent" after the rule's wait (the not-delivered-in-time check).
CREATE INDEX messages_waiting_report_idx ON messaging.messages (tenant_id, created_at) WHERE status = 'sent' AND fallback_of IS NULL;

-- The worker's list of companies with a timed rule (it then reads each company in its own scope).
CREATE FUNCTION channels.companies_with_timed_fallback() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT DISTINCT tenant_id FROM channels.fallback_rules WHERE enabled AND after_minutes IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION channels.companies_with_timed_fallback() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION channels.companies_with_timed_fallback() TO whinmkt_app;

-- Down Migration

DROP FUNCTION channels.companies_with_timed_fallback();
DROP INDEX messaging.messages_waiting_report_idx;
DROP INDEX messaging.messages_fallback_of_idx;
ALTER TABLE messaging.messages DROP COLUMN template_name;
ALTER TABLE messaging.messages DROP COLUMN fallback_rule_id;
ALTER TABLE messaging.messages DROP COLUMN fallback_of;
DROP TABLE channels.fallback_rules;
