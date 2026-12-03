-- M08 fix round 1.
--
-- MF-1 (WD-89): an answer from a public form, landing page or pop-up whose email or phone belongs
-- to a contact we already have is not linked to that contact when it arrives. It waits on the
-- answer itself until the emailed link is confirmed (then it is matched by the confirmed email
-- only), or stays not linked when there is no email to confirm.
--   link_status: linked (the usual case: a new contact was made, or the answer was confirmed),
--                awaiting_confirmation (a link was emailed), not_linked (no email to confirm).
--   held_intake: what the lead intake needs once the link is confirmed (cleared then).
ALTER TABLE forms.submissions
  ADD COLUMN link_status text NOT NULL DEFAULT 'linked' CHECK (link_status IN ('linked', 'awaiting_confirmation', 'not_linked')),
  ADD COLUMN held_intake jsonb CHECK (held_intake IS NULL OR (jsonb_typeof(held_intake) = 'object' AND length(held_intake::text) <= 40000));

-- CW-3: a POST with a bad signature does not change a connection's health (anyone who knows the
-- address could turn it red); it is counted on its own.
ALTER TABLE leads.ad_connections
  ADD COLUMN signature_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN last_signature_failure_at timestamptz;
ALTER TABLE leads.site_connections
  ADD COLUMN signature_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN last_signature_failure_at timestamptz;
