-- M20-14: deliverability. Per brand email set-up: the dedicated IP or pool name from the provider,
-- and the pause of promotional email when complaints or hard bounces cross the pause threshold
-- (transactional email keeps going); resuming is a person's decision. The rates read the provider
-- events of the last 7 days per set-up (index below).

-- Up Migration
ALTER TABLE email.provider_configs
  ADD COLUMN ip_pool text CHECK (ip_pool IS NULL OR (length(ip_pool) BETWEEN 1 AND 100 AND ip_pool !~ '[\s<>]')),
  ADD COLUMN promo_paused_at timestamptz,
  ADD COLUMN promo_paused_reason text CHECK (promo_paused_reason IS NULL OR promo_paused_reason IN ('complaints', 'hard_bounces')),
  ADD COLUMN promo_pause_request_id uuid,
  ADD COLUMN promo_resumed_at timestamptz;

CREATE INDEX provider_events_config_received_idx ON email.provider_events (tenant_id, config_id, received_at);

-- Down Migration
DROP INDEX email.provider_events_config_received_idx;
ALTER TABLE email.provider_configs DROP COLUMN ip_pool, DROP COLUMN promo_paused_at, DROP COLUMN promo_paused_reason, DROP COLUMN promo_pause_request_id, DROP COLUMN promo_resumed_at;
