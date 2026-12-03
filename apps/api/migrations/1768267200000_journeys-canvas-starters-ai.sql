-- Up Migration
-- M09 wave 2: where a journey came from.
--   origin: blank (made by a person), starter (M09-06, a starter journey: origin_detail.starter is
--           its key), ai (M09-05, the Journey agent drafted it from a sentence: origin_detail has the
--           run id, the confidence, the reasons, a plain-words note per step and what is left to fill;
--           the sentence is kept with personal data masked, as the run log keeps it).
-- No new table: journeys.journeys keeps its row-level security (app.enable_tenant_isolation).
ALTER TABLE journeys.journeys
  ADD COLUMN origin text NOT NULL DEFAULT 'blank' CHECK (origin IN ('blank', 'starter', 'ai')),
  ADD COLUMN origin_detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(origin_detail) = 'object' AND length(origin_detail::text) <= 20000);

-- Down Migration
ALTER TABLE journeys.journeys DROP COLUMN origin_detail, DROP COLUMN origin;
