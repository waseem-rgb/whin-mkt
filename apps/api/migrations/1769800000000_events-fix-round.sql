-- Up Migration

-- M14 system test fix round.
-- CW6 (WD-202): the promo code's value as it was when the person registered (a later edit of the
-- code does not change what they pay).
ALTER TABLE events.registrations
  ADD COLUMN promo_kind text CHECK (promo_kind IN ('percent', 'fixed')),
  ADD COLUMN promo_value numeric(14, 3) CHECK (promo_value > 0),
  -- CW2 / CW3 (WD-203): after the follow-up ran, one attended / no-show correction is recorded on
  -- the timeline per registration (no repeated journey starts or score swings).
  ADD COLUMN attendance_corrected_at timestamptz,
  -- MF2 / CW4: an email that must go later (the worker sends it and clears this): the "place opened"
  -- email of someone moved up inside a payment webhook, a marketing follow-up waiting for the
  -- promotional window.
  ADD COLUMN mail_due text CHECK (mail_due IN ('promoted', 'promoted_pay', 'thank_you', 'missed_you'));
UPDATE events.registrations r SET promo_kind = p.kind, promo_value = p.value FROM events.promo_codes p WHERE p.id = r.promo_code_id;
CREATE INDEX registrations_mail_due_idx ON events.registrations (tenant_id, mail_due) WHERE mail_due IS NOT NULL;

-- MF3: partly refunded orders of a cancelled event are refunded too; mail_due is worker work.
CREATE OR REPLACE FUNCTION events.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, events AS $$
  SELECT tenant_id FROM events.registrations WHERE status = 'pending_payment' AND hold_expires_at <= at
  UNION SELECT tenant_id FROM events.orders WHERE status = 'paid' AND receipt_sent_at IS NULL
  UNION SELECT o.tenant_id FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id
         WHERE o.status IN ('paid', 'partly_refunded') AND r.status = 'cancelled' AND r.cancelled_by IN ('payment', 'event')
  UNION SELECT tenant_id FROM events.events WHERE status = 'published' AND followups_done_at IS NULL AND ends_at <= at - interval '1 hour'
  UNION SELECT tenant_id FROM events.registrations WHERE mail_due IS NOT NULL
$$;

-- Down Migration

CREATE OR REPLACE FUNCTION events.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, events AS $$
  SELECT tenant_id FROM events.registrations WHERE status = 'pending_payment' AND hold_expires_at <= at
  UNION SELECT tenant_id FROM events.orders WHERE status = 'paid' AND receipt_sent_at IS NULL
  UNION SELECT o.tenant_id FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id
         WHERE o.status = 'paid' AND r.status = 'cancelled' AND r.cancelled_by IN ('payment', 'event')
  UNION SELECT tenant_id FROM events.events WHERE status = 'published' AND followups_done_at IS NULL AND ends_at <= at - interval '1 hour'
$$;
DROP INDEX events.registrations_mail_due_idx;
ALTER TABLE events.registrations DROP COLUMN promo_kind, DROP COLUMN promo_value, DROP COLUMN attendance_corrected_at, DROP COLUMN mail_due;
