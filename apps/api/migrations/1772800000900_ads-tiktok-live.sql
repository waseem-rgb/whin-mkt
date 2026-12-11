-- M20-08: TikTok Ads joins the ad platforms (a practice platform like the others), and an OAuth state
-- remembers whether the connection is a practice (mock) or a live one.

-- Up Migration
ALTER TABLE ads.accounts DROP CONSTRAINT accounts_platform_check;
ALTER TABLE ads.accounts ADD CONSTRAINT accounts_platform_check CHECK (platform IN ('google', 'meta', 'linkedin', 'tiktok'));
ALTER TABLE ads.oauth_states DROP CONSTRAINT oauth_states_platform_check;
ALTER TABLE ads.oauth_states ADD CONSTRAINT oauth_states_platform_check CHECK (platform IN ('google', 'meta', 'linkedin', 'tiktok'));
ALTER TABLE ads.grants DROP CONSTRAINT grants_platform_check;
ALTER TABLE ads.grants ADD CONSTRAINT grants_platform_check CHECK (platform IN ('google', 'meta', 'linkedin', 'tiktok'));
ALTER TABLE ads.oauth_states ADD COLUMN mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live'));

-- Down Migration
ALTER TABLE ads.oauth_states DROP COLUMN mode;
DELETE FROM ads.grants WHERE platform = 'tiktok';
DELETE FROM ads.oauth_states WHERE platform = 'tiktok';
DELETE FROM ads.accounts WHERE platform = 'tiktok';
ALTER TABLE ads.grants DROP CONSTRAINT grants_platform_check;
ALTER TABLE ads.grants ADD CONSTRAINT grants_platform_check CHECK (platform IN ('google', 'meta', 'linkedin'));
ALTER TABLE ads.oauth_states DROP CONSTRAINT oauth_states_platform_check;
ALTER TABLE ads.oauth_states ADD CONSTRAINT oauth_states_platform_check CHECK (platform IN ('google', 'meta', 'linkedin'));
ALTER TABLE ads.accounts DROP CONSTRAINT accounts_platform_check;
ALTER TABLE ads.accounts ADD CONSTRAINT accounts_platform_check CHECK (platform IN ('google', 'meta', 'linkedin'));
