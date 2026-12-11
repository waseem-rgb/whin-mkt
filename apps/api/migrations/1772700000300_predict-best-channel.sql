-- Up Migration

-- M24-05 Best channel per person (WD-277): the channel each person with profiling consent answers
-- most (or the company's best, marked as such), with their counts per channel.

ALTER TABLE predict.customer_values
  ADD COLUMN best_channel text CHECK (best_channel IN ('email', 'whatsapp', 'sms', 'push')),
  -- person: from their own messages; company: too few of their own, so the company's best they can be reached on.
  ADD COLUMN best_channel_basis text CHECK (best_channel_basis IN ('person', 'company')),
  -- {channel: {sent, responses, rate}} of the last 180 days
  ADD COLUMN channel_rates jsonb CHECK (channel_rates IS NULL OR (jsonb_typeof(channel_rates) = 'object' AND length(channel_rates::text) <= 1000)),
  ADD COLUMN best_channel_model_id uuid REFERENCES predict.value_models (id),
  ADD CONSTRAINT customer_values_best_channel_set CHECK ((best_channel IS NULL) = (best_channel_model_id IS NULL) AND (best_channel IS NULL) = (best_channel_basis IS NULL));

-- Down Migration
ALTER TABLE predict.customer_values DROP CONSTRAINT customer_values_best_channel_set,
  DROP COLUMN best_channel_model_id, DROP COLUMN channel_rates, DROP COLUMN best_channel_basis, DROP COLUMN best_channel;
