-- Up Migration

-- M14-02 tickets and payments: ticket types per event (free or paid; price in the company's
-- currency; a capacity of their own inside the event's; a sales window), promo codes (percent or
-- fixed, limits, validity, which types), orders paid through one payment provider per company (the
-- built-in mock gateway standalone, WHIN-Finance payment links and invoices when linked), seats
-- held while a person pays (released when the hold runs out or the payment fails), refunds through
-- the same provider, and receipts. Money is numeric (never floating point).
-- M14-04 follow-ups: after an event ends, people who did not come are marked as no-shows; the
-- recording and survey links; thank-you / missed-you emails; journeys and lead scores react.
-- Every table is per company.

-- ------------------------------------------------------------------ registrations and events
ALTER TABLE events.registrations DROP CONSTRAINT registrations_status_check;
-- pending_payment: a seat held while the person pays (until hold_expires_at).
ALTER TABLE events.registrations ADD CONSTRAINT registrations_status_check CHECK (status IN ('awaiting_email', 'pending_payment', 'confirmed', 'waitlisted', 'cancelled'));
ALTER TABLE events.registrations DROP CONSTRAINT registrations_cancelled_by_check;
ALTER TABLE events.registrations ADD CONSTRAINT registrations_cancelled_by_check CHECK (cancelled_by IN ('registrant', 'staff', 'event', 'payment', 'refund'));
ALTER TABLE events.registrations
  ADD COLUMN ticket_type_id uuid,
  ADD COLUMN promo_code_id uuid,
  ADD COLUMN hold_expires_at timestamptz,
  -- The key the registration page sent: the same answer twice never makes two registrations.
  ADD COLUMN idempotency_key text CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,64}$'),
  -- M14-04: marked after the event ended (confirmed, never checked in) or by staff (online events).
  ADD COLUMN no_show_at timestamptz,
  ADD COLUMN attended_marked_by text CHECK (length(attended_marked_by) <= 200);
CREATE UNIQUE INDEX registrations_idempotency_idx ON events.registrations (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX registrations_hold_idx ON events.registrations (tenant_id, hold_expires_at) WHERE status = 'pending_payment';

ALTER TABLE events.events
  ADD COLUMN recording_url text CHECK (length(recording_url) <= 1000),
  ADD COLUMN survey_url text CHECK (length(survey_url) <= 1000),
  -- The built-in thank-you (attended) and missed-you (no-show) emails after the event.
  ADD COLUMN follow_up_emails boolean NOT NULL DEFAULT true,
  ADD COLUMN followups_done_at timestamptz;
CREATE INDEX events_followups_idx ON events.events (ends_at) WHERE status = 'published' AND followups_done_at IS NULL;

ALTER TABLE events.messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE events.messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('confirmed', 'waitlisted', 'promoted', 'cancelled', 'updated', 'event_cancelled', 'reminder_link',
  'promoted_pay', 'payment_failed', 'hold_expired', 'receipt', 'refunded', 'thank_you', 'missed_you'));

-- ------------------------------------------------------------------ ticket types
CREATE TABLE events.ticket_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  event_id uuid NOT NULL REFERENCES events.events (id),
  -- The name on the page, per language ({"en": "VIP", "hi": "वीआईपी"}).
  name jsonb NOT NULL CHECK (jsonb_typeof(name) = 'object' AND length(name::text) <= 1000),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object' AND length(description::text) <= 3000),
  kind text NOT NULL CHECK (kind IN ('free', 'paid')),
  -- Tax included (WD-196). Free: 0.
  price numeric(14, 3) NOT NULL DEFAULT 0 CHECK (price >= 0 AND price <= 10000000),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- Places of this type (inside the event's capacity). NULL: no own limit.
  capacity integer CHECK (capacity BETWEEN 1 AND 100000),
  sales_start_at timestamptz,
  sales_end_at timestamptz,
  position integer NOT NULL DEFAULT 0,
  -- hidden: no longer offered (a type that was sold is never deleted).
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'free') = (price = 0)),
  CHECK (sales_end_at IS NULL OR sales_start_at IS NULL OR sales_end_at > sales_start_at)
);
CREATE INDEX ticket_types_event_idx ON events.ticket_types (tenant_id, event_id, position);
SELECT app.enable_tenant_isolation('events.ticket_types');
GRANT SELECT, INSERT, UPDATE ON events.ticket_types TO whinmkt_app;
ALTER TABLE events.registrations ADD CONSTRAINT registrations_ticket_type_fk FOREIGN KEY (ticket_type_id) REFERENCES events.ticket_types (id);

-- ------------------------------------------------------------------ promo codes
CREATE TABLE events.promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  event_id uuid NOT NULL REFERENCES events.events (id),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{3,30}$'),
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  -- percent: 1–100; fixed: an amount in the company's currency.
  value numeric(14, 3) NOT NULL CHECK (value > 0),
  -- Empty: every paid type of the event.
  ticket_type_ids uuid[] NOT NULL DEFAULT '{}',
  max_uses integer CHECK (max_uses BETWEEN 1 AND 100000),
  valid_from timestamptz,
  valid_until timestamptz,
  active boolean NOT NULL DEFAULT true,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'percent' OR value <= 100),
  CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until > valid_from)
);
CREATE UNIQUE INDEX promo_codes_code_idx ON events.promo_codes (event_id, code);
SELECT app.enable_tenant_isolation('events.promo_codes');
GRANT SELECT, INSERT, UPDATE ON events.promo_codes TO whinmkt_app;
ALTER TABLE events.registrations ADD CONSTRAINT registrations_promo_code_fk FOREIGN KEY (promo_code_id) REFERENCES events.promo_codes (id);

-- ------------------------------------------------------------------ payment settings (receipts)
CREATE TABLE events.payment_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenant.companies (id),
  -- GSTIN (India), TRN (UAE): the label comes from the country pack.
  tax_registration text CHECK (length(tax_registration) <= 40),
  address text CHECK (length(address) <= 500),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_isolation('events.payment_settings');
GRANT SELECT, INSERT, UPDATE ON events.payment_settings TO whinmkt_app;

-- ------------------------------------------------------------------ orders
CREATE TABLE events.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  -- The receipt number (R-<year>-<seq>), given when the order is paid.
  number text CHECK (length(number) <= 40),
  event_id uuid NOT NULL REFERENCES events.events (id),
  registration_id uuid NOT NULL REFERENCES events.registrations (id),
  ticket_type_id uuid NOT NULL REFERENCES events.ticket_types (id),
  promo_code_id uuid REFERENCES events.promo_codes (id),
  -- mock_gateway: the built-in local gateway (standalone); finance: WHIN-Finance payment link + invoice.
  provider text NOT NULL CHECK (provider IN ('mock_gateway', 'finance')),
  provider_ref text CHECK (length(provider_ref) <= 200),
  checkout_url text CHECK (length(checkout_url) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded', 'partly_refunded')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  list_price numeric(14, 3) NOT NULL CHECK (list_price >= 0),
  discount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14, 3) NOT NULL CHECK (total > 0),
  -- The tax inside the total, from the country pack's rate (WD-196); WHIN-Finance's own when linked.
  tax_label text CHECK (length(tax_label) <= 20),
  tax_rate numeric(6, 3),
  tax_amount numeric(14, 3),
  refunded numeric(14, 3) NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  invoice_ref text CHECK (length(invoice_ref) <= 200),
  invoice_number text CHECK (length(invoice_number) <= 60),
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  failed_at timestamptz,
  -- When the confirmation and receipt emails went (claimed once).
  receipt_sent_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (discount <= list_price),
  CHECK (refunded <= total)
);
-- One open order per registration ("Pay now" again returns it).
CREATE UNIQUE INDEX orders_open_idx ON events.orders (registration_id) WHERE status = 'pending';
CREATE UNIQUE INDEX orders_number_idx ON events.orders (tenant_id, number) WHERE number IS NOT NULL;
CREATE INDEX orders_event_idx ON events.orders (tenant_id, event_id, created_at DESC);
CREATE INDEX orders_provider_idx ON events.orders (tenant_id, provider, provider_ref);
SELECT app.enable_tenant_isolation('events.orders');
GRANT SELECT, INSERT, UPDATE ON events.orders TO whinmkt_app;

CREATE TABLE events.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  order_id uuid NOT NULL REFERENCES events.orders (id),
  amount numeric(14, 3) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 300),
  status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  provider_ref text CHECK (length(provider_ref) <= 200),
  -- WHIN-Finance's credit note when linked.
  credit_note_number text CHECK (length(credit_note_number) <= 60),
  ticket_cancelled boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_order_idx ON events.refunds (tenant_id, order_id, created_at);
SELECT app.enable_tenant_isolation('events.refunds');
GRANT SELECT, INSERT ON events.refunds TO whinmkt_app;

-- ------------------------------------------------------------------ the mock gateway (local only)
-- The built-in gateway's hosted checkout sessions (a real gateway keeps these on its side).
CREATE TABLE events.mock_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  order_id uuid NOT NULL REFERENCES events.orders (id),
  amount numeric(14, 3) NOT NULL,
  currency text NOT NULL,
  description text NOT NULL CHECK (length(description) <= 300),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'succeeded', 'failed', 'pending')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
SELECT app.enable_tenant_isolation('events.mock_checkouts');
GRANT SELECT, INSERT, UPDATE ON events.mock_checkouts TO whinmkt_app;

-- Payment webhooks received (provider and event id): a replay is answered and changes nothing.
CREATE TABLE events.payment_webhooks (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  provider text NOT NULL CHECK (provider IN ('mock_gateway', 'finance')),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (length(type) <= 60),
  order_id uuid,
  outcome text NOT NULL CHECK (length(outcome) <= 60),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider, event_id)
);
SELECT app.enable_tenant_isolation('events.payment_webhooks');
GRANT SELECT, INSERT ON events.payment_webhooks TO whinmkt_app;
GRANT UPDATE (outcome) ON events.payment_webhooks TO whinmkt_app;

-- ------------------------------------------------------------------ the events worker (every 15 s)
-- Companies with something due: a seat hold that ran out, a paid order whose emails have not gone
-- (or that needs its money back), an event that ended and was not followed up.
CREATE FUNCTION events.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, events AS $$
  SELECT tenant_id FROM events.registrations WHERE status = 'pending_payment' AND hold_expires_at <= at
  UNION SELECT tenant_id FROM events.orders WHERE status = 'paid' AND receipt_sent_at IS NULL
  UNION SELECT o.tenant_id FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id
         WHERE o.status = 'paid' AND r.status = 'cancelled' AND r.cancelled_by IN ('payment', 'event')
  UNION SELECT tenant_id FROM events.events WHERE status = 'published' AND followups_done_at IS NULL AND ends_at <= at - interval '1 hour'
$$;
REVOKE ALL ON FUNCTION events.companies_with_work(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION events.companies_with_work(timestamptz) TO whinmkt_app;

-- ------------------------------------------------------------------ journeys: event triggers (M14-04)
-- Registered (a place), waitlisted, cancelled, and after the event attended (checked in or marked)
-- and no-show reach the journey outbox like the other timeline events, with the event's brand.
CREATE OR REPLACE FUNCTION journeys.from_contact_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kind text := CASE
    WHEN NEW.type IN ('form_submitted', 'page_visit', 'purchase', 'segment_joined') THEN NEW.type
    WHEN NEW.type = 'message_opened' AND NEW.channel = 'email' THEN 'email_opened'
    WHEN NEW.type = 'message_clicked' AND NEW.channel = 'email' THEN 'email_clicked'
    WHEN NEW.type = 'event_registered' AND NEW.summary->>'status' = 'confirmed' THEN 'event_registered'
    WHEN NEW.type = 'event_registered' AND NEW.summary->>'status' = 'waitlisted' THEN 'event_waitlisted'
    WHEN NEW.type = 'event_cancelled' THEN 'event_cancelled'
    WHEN NEW.type IN ('event_attended', 'event_no_show') THEN NEW.type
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

-- Down Migration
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
DROP FUNCTION events.companies_with_work(timestamptz);
DROP TABLE events.payment_webhooks, events.mock_checkouts, events.refunds, events.orders, events.payment_settings;
ALTER TABLE events.registrations DROP CONSTRAINT registrations_promo_code_fk, DROP CONSTRAINT registrations_ticket_type_fk;
DROP TABLE events.promo_codes, events.ticket_types;
ALTER TABLE events.messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE events.messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('confirmed', 'waitlisted', 'promoted', 'cancelled', 'updated', 'event_cancelled', 'reminder_link'));
ALTER TABLE events.events DROP COLUMN recording_url, DROP COLUMN survey_url, DROP COLUMN follow_up_emails, DROP COLUMN followups_done_at;
ALTER TABLE events.registrations DROP COLUMN ticket_type_id, DROP COLUMN promo_code_id, DROP COLUMN hold_expires_at, DROP COLUMN idempotency_key, DROP COLUMN no_show_at, DROP COLUMN attended_marked_by;
ALTER TABLE events.registrations DROP CONSTRAINT IF EXISTS registrations_status_check;
ALTER TABLE events.registrations ADD CONSTRAINT registrations_status_check CHECK (status IN ('awaiting_email', 'confirmed', 'waitlisted', 'cancelled'));
ALTER TABLE events.registrations DROP CONSTRAINT IF EXISTS registrations_cancelled_by_check;
ALTER TABLE events.registrations ADD CONSTRAINT registrations_cancelled_by_check CHECK (cancelled_by IN ('registrant', 'staff', 'event'));
