-- Up Migration

-- M10-02, M10-03, M10-04: Analytics & ROI (funnel, campaign ROI, attribution models).
-- Touchpoints are read where the other modules already record them (lead records, form answers,
-- page views on the timeline, email / WhatsApp / SMS link clicks, journey entries, sends); no copy
-- is kept, so the reports are always current. The indexes below keep those reads fast (WD-116):
-- each one serves the "this contact's touchpoints in a time window" read of one source, or the
-- "leads of these brands created in the range" read of the cohort.

CREATE SCHEMA analytics;
GRANT USAGE ON SCHEMA analytics TO whinmkt_app;

-- ------------------------------------------------------------------ company settings (WD-114, WD-117)
CREATE TABLE analytics.settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- Touchpoints count for a conversion when they happened at most this many days before it.
  lookback_days integer NOT NULL DEFAULT 30 CHECK (lookback_days BETWEEN 1 AND 365),
  -- Whether a message sent (not only a click) is a touchpoint.
  include_sends boolean NOT NULL DEFAULT false,
  default_model text NOT NULL DEFAULT 'linear' CHECK (default_model IN ('first', 'last', 'linear', 'time_decay', 'position', 'recorded')),
  updated_by uuid,
  updated_by_name text NOT NULL DEFAULT '' CHECK (length(updated_by_name) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('analytics.settings');
GRANT SELECT, INSERT, UPDATE ON analytics.settings TO whinmkt_app;

-- ------------------------------------------------------------------ indexes for the reports (WD-116)
-- The cohort: leads of a brand created in a range.
CREATE INDEX records_brand_lead_created_idx ON pipeline.records (tenant_id, brand_id, created_at) WHERE kind = 'lead';
-- Touchpoints per contact in a window.
CREATE INDEX send_messages_contact_idx ON email.send_messages (tenant_id, contact_id, sent_at) WHERE contact_id IS NOT NULL;
CREATE INDEX submissions_contact_idx ON forms.submissions (tenant_id, contact_id, received_at) WHERE contact_id IS NOT NULL;
CREATE INDEX broadcast_clicks_recipient_idx ON messaging.broadcast_clicks (tenant_id, recipient_id, clicked_at);
CREATE INDEX messages_contact_idx ON messaging.messages (tenant_id, contact_id, created_at) WHERE contact_id IS NOT NULL AND kind = 'campaign';
CREATE INDEX enrolments_contact_entered_idx ON journeys.enrolments (tenant_id, contact_id, entered_at);
-- Page views and site visits per brand and day are already keyed by (page | site, day).

-- Down Migration

DROP INDEX journeys.enrolments_contact_entered_idx;
DROP INDEX messaging.messages_contact_idx;
DROP INDEX messaging.broadcast_clicks_recipient_idx;
DROP INDEX forms.submissions_contact_idx;
DROP INDEX email.send_messages_contact_idx;
DROP INDEX pipeline.records_brand_lead_created_idx;
DROP SCHEMA analytics CASCADE;
