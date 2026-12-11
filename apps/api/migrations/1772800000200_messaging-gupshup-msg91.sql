-- Up Migration

-- M20-02 / M20-03: Gupshup and MSG91 (India) as WhatsApp and SMS providers, beside Meta Cloud API and
-- the Twilio-style SMS route. Practice mode (mock) works for each without an account.
ALTER TABLE messaging.provider_configs DROP CONSTRAINT provider_configs_provider_check;
ALTER TABLE messaging.provider_configs ADD CONSTRAINT provider_configs_provider_check CHECK (provider IN ('mock', 'meta_cloud', 'twilio', 'gupshup', 'msg91'));

-- Down Migration

DELETE FROM messaging.provider_configs WHERE provider IN ('gupshup', 'msg91');
ALTER TABLE messaging.provider_configs DROP CONSTRAINT provider_configs_provider_check;
ALTER TABLE messaging.provider_configs ADD CONSTRAINT provider_configs_provider_check CHECK (provider IN ('mock', 'meta_cloud', 'twilio'));
