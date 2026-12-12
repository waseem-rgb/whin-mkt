-- M29-05 Data hygiene agent (WD-427): the company's stale-consent age (months; default 24). A
-- consent given longer ago than this, with no activity since, is proposed for "ask again".

-- Up Migration
ALTER TABLE agents.settings ADD COLUMN stale_consent_months smallint NOT NULL DEFAULT 24 CHECK (stale_consent_months BETWEEN 6 AND 60);

-- Down Migration
ALTER TABLE agents.settings DROP COLUMN stale_consent_months;
