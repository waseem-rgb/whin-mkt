-- Up Migration

-- M12-03 the unified social inbox: comments on our posts, direct messages and mentions of our
-- connected accounts, delivered by each network's (mock) signed webhook. People assign them, tag
-- them, close / reopen them, answer them (the answer goes back through the network as an outbox row)
-- and turn one into a lead (built-in pipeline, or WHIN-CRM when linked). Each item carries a
-- sentiment (local classifier) and a flag when its words look like instructions to an AI.
-- M12-04 basic listening: keywords per brand, the mentions a (mock) listening source finds for
-- them, spike alerts and the weekly summary. Every table is per company (RLS). The words people
-- wrote are personal data: erased with the contact (privacy) — WD-153.

-- ------------------------------------------------------------------ the inbox
CREATE TABLE social.inbox_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  account_id uuid NOT NULL REFERENCES social.accounts (id),
  network text NOT NULL CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube')),
  kind text NOT NULL CHECK (kind IN ('comment', 'dm', 'mention')),
  -- The network's own id of the comment / message / mention: each is kept once per account.
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 200),
  -- A comment: on which of our published posts (when we know it), and the post's address.
  post_target_id uuid REFERENCES social.post_targets (id) ON DELETE SET NULL,
  post_url text CHECK (length(post_url) <= 500),
  -- The person on the network (their id there, @handle and name as they show them).
  author_id text NOT NULL CHECK (length(author_id) BETWEEN 1 AND 100),
  author_handle text NOT NULL CHECK (length(author_handle) BETWEEN 1 AND 100),
  author_name text NOT NULL DEFAULT '' CHECK (length(author_name) <= 120),
  text text NOT NULL DEFAULT '' CHECK (length(text) <= 2000),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  sentiment text NOT NULL DEFAULT 'neutral' CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  sentiment_score smallint NOT NULL DEFAULT 0 CHECK (sentiment_score BETWEEN -100 AND 100),
  -- The words look like an instruction to an AI (shown on the item; the AI draft treats them as data).
  instruction_like boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  assigned_to uuid REFERENCES identity.users (id),
  assigned_name text CHECK (length(assigned_name) <= 200),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  unread boolean NOT NULL DEFAULT true,
  -- Made when a person turns the item into a lead (no email, phone or consent: WD-155).
  contact_id uuid REFERENCES contacts.contacts (id),
  lead_id uuid REFERENCES pipeline.records (id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by_name text CHECK (length(closed_by_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, external_id)
);
CREATE INDEX inbox_items_list_idx ON social.inbox_items (tenant_id, status, received_at DESC);
CREATE INDEX inbox_items_brand_idx ON social.inbox_items (tenant_id, brand_id, received_at DESC);
CREATE INDEX inbox_items_author_idx ON social.inbox_items (tenant_id, account_id, author_id, received_at);
CREATE INDEX inbox_items_contact_idx ON social.inbox_items (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX inbox_items_tags_idx ON social.inbox_items USING gin (tags);
SELECT app.enable_tenant_isolation('social.inbox_items');
GRANT SELECT, INSERT, UPDATE, DELETE ON social.inbox_items TO whinmkt_app;

-- Our answers: an outbox. Written in one transaction (queued), sent through the network's provider
-- in another (sending → sent, or tried again after 1 and 5 minutes, then failed).
CREATE TABLE social.inbox_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  item_id uuid NOT NULL REFERENCES social.inbox_items (id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES social.accounts (id),
  text text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  last_error text CHECK (last_error IN ('token_expired', 'rate_limited', 'temporary', 'rejected', 'account_disconnected', 'window_closed', 'interrupted')),
  external_id text CHECK (length(external_id) <= 200),
  external_url text CHECK (length(external_url) <= 500),
  sent_at timestamptz,
  ai_drafted boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inbox_replies_item_idx ON social.inbox_replies (tenant_id, item_id, created_at);
CREATE INDEX inbox_replies_due_idx ON social.inbox_replies (next_attempt_at) WHERE status IN ('queued', 'sending');
SELECT app.enable_tenant_isolation('social.inbox_replies');
GRANT SELECT, INSERT, UPDATE ON social.inbox_replies TO whinmkt_app;

-- The (mock) network's webhook has no session: the account id in the address (app.social_webhook_account_id,
-- set only by the webhook path, never by a person) lets it read that one account to check the signature.
CREATE POLICY accounts_webhook_lookup ON social.accounts FOR SELECT
  USING (id = nullif(current_setting('app.social_webhook_account_id', true), '')::uuid);

-- ------------------------------------------------------------------ listening
CREATE TABLE social.listening_keywords (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  keyword text NOT NULL CHECK (length(btrim(keyword)) BETWEEN 2 AND 60),
  -- Lower case, single spaces: one keyword per brand.
  keyword_norm text NOT NULL CHECK (length(keyword_norm) BETWEEN 2 AND 60),
  active boolean NOT NULL DEFAULT true,
  last_polled_at timestamptz,
  removed_at timestamptz,
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '' CHECK (length(created_by_name) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX listening_keywords_unique ON social.listening_keywords (tenant_id, brand_id, keyword_norm) WHERE removed_at IS NULL;
SELECT app.enable_tenant_isolation('social.listening_keywords');
GRANT SELECT, INSERT, UPDATE ON social.listening_keywords TO whinmkt_app;

CREATE TABLE social.mentions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  keyword_id uuid NOT NULL REFERENCES social.listening_keywords (id),
  network text NOT NULL CHECK (network IN ('facebook', 'instagram', 'linkedin', 'x', 'youtube', 'web')),
  -- The listening source's own id: a mention is kept once per brand.
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 200),
  author_handle text NOT NULL CHECK (length(author_handle) BETWEEN 1 AND 100),
  author_name text NOT NULL DEFAULT '' CHECK (length(author_name) <= 120),
  text text NOT NULL CHECK (length(text) <= 1000),
  url text CHECK (length(url) <= 500),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'hi')),
  sentiment text NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  sentiment_score smallint NOT NULL DEFAULT 0 CHECK (sentiment_score BETWEEN -100 AND 100),
  instruction_like boolean NOT NULL DEFAULT false,
  published_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  sample boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, brand_id, source_id)
);
CREATE INDEX mentions_feed_idx ON social.mentions (tenant_id, brand_id, published_at DESC);
CREATE INDEX mentions_keyword_idx ON social.mentions (tenant_id, keyword_id, published_at);
SELECT app.enable_tenant_isolation('social.mentions');
GRANT SELECT, INSERT, DELETE ON social.mentions TO whinmkt_app;

-- A spike found for a keyword on a company day (once per keyword, kind and day): WD-157.
CREATE TABLE social.listening_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  keyword_id uuid NOT NULL REFERENCES social.listening_keywords (id),
  kind text NOT NULL CHECK (kind IN ('mentions', 'negative')),
  day date NOT NULL,
  count integer NOT NULL CHECK (count >= 0),
  baseline numeric(10, 2) NOT NULL CHECK (baseline >= 0),
  inbox_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (keyword_id, kind, day)
);
CREATE INDEX listening_alerts_brand_idx ON social.listening_alerts (tenant_id, brand_id, created_at DESC);
SELECT app.enable_tenant_isolation('social.listening_alerts');
GRANT SELECT, INSERT, UPDATE ON social.listening_alerts TO whinmkt_app;

-- The weekly summary of a brand (Monday to Sunday, company time zone): WD-158.
CREATE TABLE social.listening_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant.companies (id),
  brand_id uuid NOT NULL REFERENCES tenant.brands (id),
  week_start date NOT NULL,
  week_end date NOT NULL,
  figures jsonb NOT NULL CHECK (jsonb_typeof(figures) = 'object' AND length(figures::text) <= 20000),
  inbox_request_id uuid,
  sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, week_start)
);
SELECT app.enable_tenant_isolation('social.listening_summaries');
GRANT SELECT, INSERT, UPDATE ON social.listening_summaries TO whinmkt_app;

-- The background job also runs for companies with replies to send or keywords to listen for.
CREATE OR REPLACE FUNCTION social.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, social AS $$
  SELECT DISTINCT tenant_id FROM social.posts WHERE status IN ('scheduled', 'publishing') AND scheduled_at <= at AND removed_at IS NULL
  UNION
  SELECT DISTINCT tenant_id FROM social.accounts WHERE status = 'connected'
  UNION
  SELECT DISTINCT tenant_id FROM social.inbox_replies WHERE status IN ('queued', 'sending')
  UNION
  SELECT DISTINCT tenant_id FROM social.listening_keywords WHERE removed_at IS NULL AND active
$$;

-- Down Migration

CREATE OR REPLACE FUNCTION social.companies_with_work(at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, social AS $$
  SELECT DISTINCT tenant_id FROM social.posts WHERE status IN ('scheduled', 'publishing') AND scheduled_at <= at AND removed_at IS NULL
  UNION
  SELECT DISTINCT tenant_id FROM social.accounts WHERE status = 'connected'
$$;
DROP TABLE social.listening_summaries;
DROP TABLE social.listening_alerts;
DROP TABLE social.mentions;
DROP TABLE social.listening_keywords;
DROP POLICY accounts_webhook_lookup ON social.accounts;
DROP TABLE social.inbox_replies;
DROP TABLE social.inbox_items;
