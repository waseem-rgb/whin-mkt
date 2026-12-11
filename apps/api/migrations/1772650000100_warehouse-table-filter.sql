-- Up Migration

-- M22-07 review fix round 1: reverse ETL models and warehouse audiences are a table plus an
-- optional filter (column, operator, value), never free query text. The value is bound as a
-- parameter when the statement runs; `query` keeps the statement WHIN-MKT builds from them (shown
-- to the person, with ? where the value goes). Rows saved before keep working when their old text
-- was the simple form (table and one filter), read back here; others must be opened and saved again.
ALTER TABLE integrations.warehouse_models
  ADD COLUMN source_table text CHECK (source_table ~ '^[a-z_][a-z0-9_]{0,62}(\.[a-z_][a-z0-9_]{0,62}){0,2}$'),
  ADD COLUMN filter jsonb CHECK (filter IS NULL OR jsonb_typeof(filter) = 'object');
ALTER TABLE integrations.warehouse_audiences
  ADD COLUMN source_table text CHECK (source_table ~ '^[a-z_][a-z0-9_]{0,62}(\.[a-z_][a-z0-9_]{0,62}){0,2}$'),
  ADD COLUMN filter jsonb CHECK (filter IS NULL OR jsonb_typeof(filter) = 'object');

CREATE FUNCTION pg_temp.table_of(query text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower((regexp_match(query, '^\s*select\s+(?:\*|[a-z_][a-z0-9_]*(?:\s*,\s*[a-z_][a-z0-9_]*)*)\s+from\s+([a-z_][a-z0-9_.]*)(?:\s+where\s+[a-z_][a-z0-9_]*\s*(?:=|!=|<>|>=|<=|>|<)\s*(?:''[^'']*''|-?\d+(?:\.\d+)?|true|false))?(?:\s+limit\s+\d{1,6})?\s*$', 'i'))[1])
$$;
CREATE FUNCTION pg_temp.filter_of(query text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN m IS NULL THEN NULL ELSE jsonb_build_object(
    'column', lower(m[1]),
    'operator', CASE m[2] WHEN '<>' THEN '!=' ELSE m[2] END,
    'value', CASE WHEN m[3] ~ '^''' THEN to_jsonb(substr(m[3], 2, length(m[3]) - 2))
                  WHEN lower(m[3]) IN ('true', 'false') THEN to_jsonb(lower(m[3])::boolean)
                  ELSE to_jsonb(m[3]::numeric) END) END
    FROM (SELECT regexp_match(query, '\swhere\s+([a-z_][a-z0-9_]*)\s*(=|!=|<>|>=|<=|>|<)\s*(''[^'']*''|-?\d+(?:\.\d+)?|true|false)', 'i') AS m) x
$$;
UPDATE integrations.warehouse_models SET source_table = pg_temp.table_of(query), filter = pg_temp.filter_of(query) WHERE pg_temp.table_of(query) IS NOT NULL;
UPDATE integrations.warehouse_audiences SET source_table = pg_temp.table_of(query), filter = pg_temp.filter_of(query) WHERE pg_temp.table_of(query) IS NOT NULL;

-- Down Migration
ALTER TABLE integrations.warehouse_audiences DROP COLUMN filter, DROP COLUMN source_table;
ALTER TABLE integrations.warehouse_models DROP COLUMN filter, DROP COLUMN source_table;
