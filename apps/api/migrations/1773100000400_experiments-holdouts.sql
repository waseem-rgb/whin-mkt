-- M27-05 Always-on holdout groups (WD-387). One company-wide holdout and one per brand: a stable
-- share of the people (a hash of the holdout and the person) who get no marketing messages while it is
-- on — the Compliance guard blocks them. Each change of share (and each switch on) starts a new
-- period; the results compare the holdout with the rest per period. Nothing is stored per person:
-- the counts are worked out from the contacts and their purchases, so an erased person drops out.

-- Up Migration
CREATE TABLE experiments.holdouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  -- NULL: the company-wide holdout.
  brand_id uuid REFERENCES tenant.brands (id),
  enabled boolean NOT NULL DEFAULT false,
  -- Per cent of the people, 1–20.
  share numeric(4, 1) NOT NULL DEFAULT 5 CHECK (share >= 1 AND share <= 20),
  updated_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX holdouts_scope_key ON experiments.holdouts (tenant_id, coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid));
SELECT app.enable_tenant_isolation('experiments.holdouts');
GRANT SELECT, INSERT, UPDATE ON experiments.holdouts TO whinmkt_app;

CREATE TABLE experiments.holdout_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  holdout_id uuid NOT NULL REFERENCES experiments.holdouts (id),
  share numeric(4, 1) NOT NULL CHECK (share >= 1 AND share <= 20),
  started_at timestamptz NOT NULL,
  -- NULL: the current period (the holdout is on).
  ended_at timestamptz,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX holdout_periods_open_key ON experiments.holdout_periods (tenant_id, holdout_id) WHERE ended_at IS NULL;
CREATE INDEX holdout_periods_holdout_idx ON experiments.holdout_periods (tenant_id, holdout_id, started_at DESC);
SELECT app.enable_tenant_isolation('experiments.holdout_periods');
GRANT SELECT, INSERT, UPDATE ON experiments.holdout_periods TO whinmkt_app;

-- The bucket (0–9999) of a person for a subject: the first 4 bytes of sha256("subject:key"), the
-- same as bucketOf in personal-rules.ts, so the results count the people the guard holds out.
CREATE FUNCTION experiments.bucket_of(subject text, key text) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT (('x' || substr(encode(sha256(convert_to(subject || ':' || key, 'UTF8')), 'hex'), 1, 8))::bit(32)::bigint % 10000)::integer
$$;
GRANT EXECUTE ON FUNCTION experiments.bucket_of(text, text) TO whinmkt_app;

-- Down Migration
DROP FUNCTION IF EXISTS experiments.bucket_of(text, text);
DROP TABLE IF EXISTS experiments.holdout_periods;
DROP TABLE IF EXISTS experiments.holdouts;
