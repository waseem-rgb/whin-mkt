-- Up Migration

-- M19-03 fix round 1: event delivery reads only events of finished transactions (tx below the
-- snapshot's xmin), so one long open write transaction anywhere in this database holds back every
-- company's event delivery until it ends. Platform admins see the age of the oldest open write
-- transaction on Background work. Counts only: no query text, user or company.
CREATE FUNCTION eventlog.oldest_open_transaction_seconds() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT floor(extract(epoch FROM now() - min(a.xact_start)))::integer
    FROM pg_stat_activity a
   WHERE a.datname = current_database() AND a.backend_xid IS NOT NULL AND a.pid <> pg_backend_pid() AND a.xact_start IS NOT NULL
$$;
REVOKE ALL ON FUNCTION eventlog.oldest_open_transaction_seconds() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eventlog.oldest_open_transaction_seconds() TO whinmkt_app;

-- Down Migration
DROP FUNCTION eventlog.oldest_open_transaction_seconds();
