-- M02 system test fixes.
-- CW-1: the instruction-like flags of a model step are kept on the step.
ALTER TABLE ai.run_steps ADD COLUMN flags text[] NOT NULL DEFAULT '{}';
-- CW-8: evaluation runs (eval:live) are tagged so the usage card can leave them out.
ALTER TABLE ai.runs ADD COLUMN purpose text NOT NULL DEFAULT 'app' CHECK (purpose IN ('app', 'eval'));
ALTER TABLE ai.calls ADD COLUMN purpose_tag text NOT NULL DEFAULT 'app' CHECK (purpose_tag IN ('app', 'eval'));
-- CW-3: a call reserves its estimated cost before it runs ('reserved') and is settled after.
ALTER TABLE ai.calls DROP CONSTRAINT IF EXISTS calls_outcome_check;
ALTER TABLE ai.calls ADD CONSTRAINT calls_outcome_check CHECK (outcome IN ('reserved', 'ok', 'failed', 'invalid_output', 'refused_region', 'refused_budget'));
GRANT UPDATE (outcome, provider, model, input_tokens, output_tokens, cost, latency_ms, attempts, redacted) ON ai.calls TO whinmkt_app;
