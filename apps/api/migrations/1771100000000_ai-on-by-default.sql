-- Up Migration

-- WD-228 (owner decision, 10 Dec 2026): AI is on and works for every company by default. Clients no
-- longer choose where AI processes data; the platform does. Personal data is still hidden from the AI
-- (pii_redaction, on by default) before anything is sent.
ALTER TABLE ai.company_settings ALTER COLUMN ai_processing SET DEFAULT 'allow-outside-region';
UPDATE ai.company_settings SET ai_processing = 'allow-outside-region', updated_at = now() WHERE ai_processing <> 'allow-outside-region';

-- Down Migration

ALTER TABLE ai.company_settings ALTER COLUMN ai_processing SET DEFAULT 'in-region-only';
