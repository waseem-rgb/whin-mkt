-- Up Migration

-- M14-01 events and registration: in-person, online and hybrid events of one brand, with a hosted
-- registration page (/e/<key>, also inside landing pages), consent boxes from the country pack,
-- capacity, a waitlist that moves up by itself, registration open / close times and calendar invites.
-- M14-03 QR check-in: every confirmed registration has a ticket (a signed code shown as a QR on the
-- confirmation page and email; only its SHA-256 is stored), staff per event, a check-in app that
-- works offline (scans are sent later; the first scan to reach us wins), walk-ins and live counts.
-- Every table is per company.

CREATE SCHEMA events;
GRANT USAGE ON SCHEMA events TO whinmkt_app;

-- ------------------------------------------------------------------ events
CREATE TABLE events.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  campaign_id uuid REFERENCES campaigns.campaigns (id),
  -- The public key in the event page's address (it only names the event).
  public_key text NOT NULL UNIQUE CHECK (public_key ~ '^ev_[A-Za-z0-9_-]{16,40}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  type text NOT NULL CHECK (type IN ('in_person', 'online', 'hybrid')),
  -- draft: not public; published: the page takes registrations (within the window); cancelled.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  languages text[] NOT NULL DEFAULT '{en}' CHECK (cardinality(languages) BETWEEN 1 AND 3 AND languages <@ ARRAY['en', 'ar', 'hi']),
  default_language text NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ar', 'hi')),
  -- The title and description shown on the page, per language ({"en": "...", "ar": "..."}).
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object' AND length(title::text) <= 2000),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object' AND length(description::text) <= 12000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  -- The event's own zone (the venue's; for online events the host's): times are shown in it.
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 64),
  venue_name text CHECK (length(venue_name) <= 200),
  venue_address text CHECK (length(venue_address) <= 500),
  -- Only ever shown to confirmed registrants (ticket page, confirmation email).
  join_url text CHECK (length(join_url) <= 1000),
  -- Seats: in-person places (hybrid: the in-person ones; online events: the online places). NULL: no limit.
  capacity integer CHECK (capacity BETWEEN 1 AND 100000),
  waitlist boolean NOT NULL DEFAULT true,
  registration_opens_at timestamptz,
  registration_closes_at timestamptz,
  consents text[] NOT NULL DEFAULT '{email}' CHECK (consents <@ ARRAY['email', 'whatsapp', 'sms']),
  ask_phone boolean NOT NULL DEFAULT true,
  ask_company boolean NOT NULL DEFAULT false,
  -- iCalendar SEQUENCE: goes up when the time, place or status changes (invites are sent again).
  sequence integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  cancelled_at timestamptz,
  sample boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (type = 'online' OR venue_address IS NOT NULL OR status = 'draft'),
  CHECK (registration_closes_at IS NULL OR registration_opens_at IS NULL OR registration_closes_at > registration_opens_at)
);
CREATE INDEX events_brand_idx ON events.events (tenant_id, brand_id, starts_at);
SELECT app.enable_tenant_isolation('events.events');
-- The public event page has no session: it names the public key (app.event_key, set only there).
CREATE POLICY events_public_key_lookup ON events.events FOR SELECT
  USING (public_key = nullif(current_setting('app.event_key', true), ''));
GRANT SELECT, INSERT, UPDATE ON events.events TO whinmkt_app;

-- ------------------------------------------------------------------ registrations
-- One person's place at one event. The name and email are kept for the emails and the ticket (they
-- are blanked when the person is erased). The ticket code itself is never stored: it is signed from
-- the registration (HMAC) and only its SHA-256 is kept, which the check-in app compares offline.
CREATE TABLE events.registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  event_id uuid NOT NULL REFERENCES events.events (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  contact_id uuid REFERENCES contacts.contacts (id),
  lead_id uuid REFERENCES pipeline.records (id),
  -- awaiting_email: the address belongs to a contact we already have (WD-89): nothing happens until
  -- the emailed link is confirmed. confirmed: has a place and a ticket. waitlisted. cancelled.
  status text NOT NULL CHECK (status IN ('awaiting_email', 'confirmed', 'waitlisted', 'cancelled')),
  attend_mode text NOT NULL CHECK (attend_mode IN ('in_person', 'online')),
  source text NOT NULL DEFAULT 'form' CHECK (source IN ('form', 'walk_in')),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  email text CHECK (email = lower(email) AND length(email) <= 254),
  consents jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(consents) = 'array' AND length(consents::text) <= 10000),
  utm jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(utm) = 'object' AND length(utm::text) <= 2000),
  ticket_version integer NOT NULL DEFAULT 1,
  ticket_hash text NOT NULL CHECK (ticket_hash ~ '^[0-9a-f]{64}$'),
  -- WD-89: the emailed confirmation link (keyed hash) and what the answer will do once confirmed.
  confirm_hash text,
  confirm_expires_at timestamptz,
  held_intake jsonb,
  waitlisted_at timestamptz,
  confirmed_at timestamptz,
  promoted_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by text CHECK (cancelled_by IN ('registrant', 'staff', 'event')),
  checked_in_at timestamptz,
  checked_in_by uuid,
  checked_in_by_name text,
  checked_in_device text CHECK (length(checked_in_device) <= 60),
  -- A walk-in let in above capacity by a manager.
  overbooked boolean NOT NULL DEFAULT false,
  ip text CHECK (length(ip) <= 100),
  user_agent text CHECK (length(user_agent) <= 500),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
);
CREATE UNIQUE INDEX registrations_ticket_idx ON events.registrations (tenant_id, ticket_hash);
-- One open place per address and event (a second registration gets the first one's link by email).
CREATE UNIQUE INDEX registrations_email_idx ON events.registrations (event_id, email) WHERE email IS NOT NULL AND status <> 'cancelled';
CREATE INDEX registrations_event_idx ON events.registrations (tenant_id, event_id, status, created_at);
CREATE INDEX registrations_contact_idx ON events.registrations (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
SELECT app.enable_tenant_isolation('events.registrations');
GRANT SELECT, INSERT, UPDATE ON events.registrations TO whinmkt_app;

-- ------------------------------------------------------------------ staff
-- The people who may check guests in at one event (owners and marketing managers may at every event).
CREATE TABLE events.staff (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  event_id uuid NOT NULL REFERENCES events.events (id),
  user_id uuid NOT NULL REFERENCES identity.users (id),
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);
SELECT app.enable_tenant_isolation('events.staff');
GRANT SELECT, INSERT, DELETE ON events.staff TO whinmkt_app;

-- ------------------------------------------------------------------ check-in operations
-- Every scan a check-in device sent, once (its own id): a scan sent again after a lost answer gets
-- the same answer, so the first device stays the one that checked the guest in.
CREATE TABLE events.checkin_ops (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  event_id uuid NOT NULL REFERENCES events.events (id),
  op_id uuid NOT NULL,
  registration_id uuid REFERENCES events.registrations (id),
  outcome text NOT NULL CHECK (outcome IN ('checked_in', 'already', 'unknown', 'not_confirmed')),
  device text CHECK (length(device) <= 60),
  scanned_at timestamptz,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, op_id)
);
SELECT app.enable_tenant_isolation('events.checkin_ops');
GRANT SELECT, INSERT ON events.checkin_ops TO whinmkt_app;

-- ------------------------------------------------------------------ emails to registrants
-- What was sent to whom (by registration) and what the sending gate / Compliance guard said.
CREATE TABLE events.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  registration_id uuid NOT NULL REFERENCES events.registrations (id),
  kind text NOT NULL CHECK (kind IN ('confirmed', 'waitlisted', 'promoted', 'cancelled', 'updated', 'event_cancelled', 'reminder_link')),
  status text NOT NULL CHECK (status IN ('sent', 'blocked', 'failed')),
  reasons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array'),
  provider_message_id text CHECK (length(provider_message_id) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_registration_idx ON events.messages (tenant_id, registration_id, created_at DESC);
SELECT app.enable_tenant_isolation('events.messages');
GRANT SELECT, INSERT ON events.messages TO whinmkt_app;

-- Down Migration
DROP SCHEMA events CASCADE;
