-- M20-04: app push (FCM and APNs) beside web push.
-- - push.settings: the Firebase service account's e-mail (shown) and the APNs environment
--   (sandbox for development builds, production for store builds); the keys stay sealed.
-- - push.subscriptions: an app's token is kept as fcm:<token> or apns:<hex token>, with the
--   device it came from (a keyed hash, like the CDP's device ids) so a device keeps one token.
-- - push.deliveries: when the app was opened from the push.

-- Up Migration
ALTER TABLE push.settings
  ADD COLUMN fcm_client_email text CHECK (fcm_client_email ~ '^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$' AND length(fcm_client_email) <= 200),
  ADD COLUMN apns_environment text NOT NULL DEFAULT 'production' CHECK (apns_environment IN ('sandbox', 'production'));

ALTER TABLE push.subscriptions DROP CONSTRAINT subscriptions_endpoint_check;
ALTER TABLE push.subscriptions ADD CONSTRAINT subscriptions_endpoint_check CHECK (
  (endpoint ~ '^https://[^\s<>"]+$' OR (platform = 'android' AND endpoint ~ '^fcm:[A-Za-z0-9_:.-]+$' AND length(endpoint) BETWEEN 24 AND 904) OR (platform = 'ios' AND endpoint ~ '^apns:[0-9a-f]+$' AND length(endpoint) BETWEEN 69 AND 205))
  AND length(endpoint) <= 1000);
ALTER TABLE push.subscriptions ADD COLUMN device_hash text CHECK (device_hash ~ '^[0-9a-f]{64}$');
CREATE INDEX subscriptions_device_idx ON push.subscriptions (tenant_id, brand_id, device_hash) WHERE device_hash IS NOT NULL;

ALTER TABLE push.deliveries ADD COLUMN opened_at timestamptz;

-- Down Migration
ALTER TABLE push.deliveries DROP COLUMN opened_at;
DROP INDEX push.subscriptions_device_idx;
ALTER TABLE push.subscriptions DROP COLUMN device_hash;
DELETE FROM push.subscriptions WHERE endpoint !~ '^https://';
ALTER TABLE push.subscriptions DROP CONSTRAINT subscriptions_endpoint_check;
ALTER TABLE push.subscriptions ADD CONSTRAINT subscriptions_endpoint_check CHECK (endpoint ~ '^https://[^\s<>"]+$' AND length(endpoint) <= 1000);
ALTER TABLE push.settings DROP COLUMN apns_environment, DROP COLUMN fcm_client_email;
