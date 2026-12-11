-- Up Migration

-- M24-02 Next purchase date, product affinity and discount sensitivity (WD-272, WD-273, WD-274): the
-- person's columns on predict.customer_values (empty when the model refused or the person is not in
-- its population). The models themselves are rows of predict.value_models (kinds next_purchase,
-- affinity, discount).

ALTER TABLE predict.customer_values
  ADD COLUMN next_purchase_on date,
  ADD COLUMN next_purchase_from date,
  ADD COLUMN next_purchase_to date,
  ADD COLUMN next_purchase_status text CHECK (next_purchase_status IN ('upcoming', 'overdue')),
  ADD COLUMN purchase_gap_days integer CHECK (purchase_gap_days >= 0),
  ADD COLUMN next_purchase_model_id uuid REFERENCES predict.value_models (id),
  ADD CONSTRAINT customer_values_next_purchase CHECK ((next_purchase_on IS NULL) = (next_purchase_model_id IS NULL)),
  -- Up to 3 products the person has not bought: [{product, score, lift, because: [product]}].
  ADD COLUMN affinity jsonb CHECK (affinity IS NULL OR (jsonb_typeof(affinity) = 'array' AND length(affinity::text) <= 4000)),
  ADD COLUMN favourite_product text CHECK (length(favourite_product) <= 120),
  ADD COLUMN affinity_model_id uuid REFERENCES predict.value_models (id),
  ADD COLUMN discount_share numeric(4, 3) CHECK (discount_share BETWEEN 0 AND 1),
  ADD COLUMN discount_band text CHECK (discount_band IN ('high', 'medium', 'low')),
  ADD COLUMN discount_counts jsonb CHECK (discount_counts IS NULL OR (jsonb_typeof(discount_counts) = 'object' AND length(discount_counts::text) <= 200)),
  ADD COLUMN discount_model_id uuid REFERENCES predict.value_models (id),
  ADD CONSTRAINT customer_values_discount CHECK ((discount_band IS NULL) = (discount_model_id IS NULL));
CREATE INDEX customer_values_next_idx ON predict.customer_values (tenant_id, next_purchase_on) WHERE next_purchase_on IS NOT NULL;

-- Down Migration
DROP INDEX predict.customer_values_next_idx;
ALTER TABLE predict.customer_values
  DROP CONSTRAINT customer_values_discount,
  DROP CONSTRAINT customer_values_next_purchase,
  DROP COLUMN discount_model_id, DROP COLUMN discount_counts, DROP COLUMN discount_band, DROP COLUMN discount_share,
  DROP COLUMN affinity_model_id, DROP COLUMN favourite_product, DROP COLUMN affinity,
  DROP COLUMN next_purchase_model_id, DROP COLUMN purchase_gap_days, DROP COLUMN next_purchase_status,
  DROP COLUMN next_purchase_to, DROP COLUMN next_purchase_from, DROP COLUMN next_purchase_on;
