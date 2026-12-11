-- M20-07: TikTok joins the social networks (a practice network like the others, with its own rules),
-- and a connection's OAuth state remembers whether it is a practice (mock) or a live connection, so
-- the callback finishes it the same way. Live accounts use the existing accounts.mode = 'live'.

-- Up Migration
ALTER TABLE social.accounts DROP CONSTRAINT accounts_network_check;
ALTER TABLE social.accounts ADD CONSTRAINT accounts_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'));
ALTER TABLE social.oauth_states DROP CONSTRAINT oauth_states_network_check;
ALTER TABLE social.oauth_states ADD CONSTRAINT oauth_states_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'));
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_network_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'));
ALTER TABLE social.inbox_items DROP CONSTRAINT inbox_items_network_check;
ALTER TABLE social.inbox_items ADD CONSTRAINT inbox_items_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok'));
ALTER TABLE social.mentions DROP CONSTRAINT mentions_network_check;
ALTER TABLE social.mentions ADD CONSTRAINT mentions_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok', 'web'));

ALTER TABLE social.oauth_states ADD COLUMN mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live'));

-- Why a live version stopped before any network call: live posting off, or media not built yet.
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_last_error_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_last_error_check CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'interrupted', 'no_access', 'live_off', 'media_not_built'));

-- Down Migration
UPDATE social.post_targets SET last_error = 'rejected' WHERE last_error IN ('live_off', 'media_not_built');
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_last_error_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_last_error_check CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'interrupted', 'no_access'));
ALTER TABLE social.oauth_states DROP COLUMN mode;
DELETE FROM social.mentions WHERE network = 'tiktok';
DELETE FROM social.inbox_items WHERE network = 'tiktok';
DELETE FROM social.post_targets WHERE network = 'tiktok';
DELETE FROM social.oauth_states WHERE network = 'tiktok';
DELETE FROM social.accounts WHERE network = 'tiktok';
ALTER TABLE social.mentions DROP CONSTRAINT mentions_network_check;
ALTER TABLE social.mentions ADD CONSTRAINT mentions_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'web'));
ALTER TABLE social.inbox_items DROP CONSTRAINT inbox_items_network_check;
ALTER TABLE social.inbox_items ADD CONSTRAINT inbox_items_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube'));
ALTER TABLE social.post_targets DROP CONSTRAINT post_targets_network_check;
ALTER TABLE social.post_targets ADD CONSTRAINT post_targets_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube'));
ALTER TABLE social.oauth_states DROP CONSTRAINT oauth_states_network_check;
ALTER TABLE social.oauth_states ADD CONSTRAINT oauth_states_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube'));
ALTER TABLE social.accounts DROP CONSTRAINT accounts_network_check;
ALTER TABLE social.accounts ADD CONSTRAINT accounts_network_check CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube'));
