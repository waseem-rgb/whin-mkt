-- Up Migration

-- M24-03 Lookalike audiences (WD-275): a lookalike is a saved static list (segments.segments,
-- kind 'list') filled with the people most like a seed (top customers by lifetime value, or a list
-- or segment). Here: how it was made, its holdout figures, and per member the similarity and the
-- signals that made them similar. Only people with profiling consent are used.

CREATE TABLE predict.lookalikes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  list_id uuid NOT NULL REFERENCES segments.segments (id),
  -- top_clv: the top share of customers by 12-month value; list / segment: its members.
  seed_kind text NOT NULL CHECK (seed_kind IN ('top_clv', 'list', 'segment')),
  seed_share numeric(3, 2) CHECK (seed_share IN (0.10, 0.20)),
  seed_id uuid REFERENCES segments.segments (id),
  CHECK ((seed_kind = 'top_clv') = (seed_share IS NOT NULL) AND (seed_kind = 'top_clv') = (seed_id IS NULL)),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5000),
  -- {seed, candidates, size, heldOut, foundInAudience, recall, chance, lift, signals}
  metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object' AND length(metrics::text) <= 4000),
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, list_id)
);
SELECT app.enable_tenant_isolation('predict.lookalikes');
GRANT SELECT, INSERT, UPDATE, DELETE ON predict.lookalikes TO whinmkt_app;

CREATE TABLE predict.lookalike_members (
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  lookalike_id uuid NOT NULL REFERENCES predict.lookalikes (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts.contacts (id),
  rank integer NOT NULL CHECK (rank >= 1),
  similarity numeric(5, 4) NOT NULL CHECK (similarity BETWEEN 0 AND 1),
  -- [{feature, direction}] (at most 3)
  reasons jsonb NOT NULL CHECK (jsonb_typeof(reasons) = 'array' AND length(reasons::text) <= 1000),
  PRIMARY KEY (tenant_id, lookalike_id, contact_id)
);
CREATE INDEX lookalike_members_contact_idx ON predict.lookalike_members (tenant_id, contact_id);
SELECT app.enable_tenant_isolation('predict.lookalike_members');
GRANT SELECT, INSERT, DELETE ON predict.lookalike_members TO whinmkt_app;

-- Down Migration
DROP TABLE predict.lookalike_members;
DROP TABLE predict.lookalikes;
