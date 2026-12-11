-- Up Migration

-- M25-03 fix round 1 (review issue 8, WD-239): memory and temporary files of Ask your data queries.
-- The API switches to whinmkt_insights with SET LOCAL ROLE, which does not apply a role's own
-- settings (those apply only when logging in as the role, and it cannot log in). So the limits
-- are set per query by the API itself (InsightsQueryRunner: work_mem 16MB, temp_file_limit 100MB,
-- before it switches role). work_mem anyone may set; temp_file_limit only a superuser or a role
-- granted SET on it, hence the grant to whinmkt_app. The query role itself gets no such right, and
-- the checker refuses SET and set_config, so a query cannot raise them.
-- The role settings below are the same limits for any session that ever runs as the role.
ALTER ROLE whinmkt_insights SET temp_file_limit = '100MB';
ALTER ROLE whinmkt_insights SET work_mem = '16MB';
GRANT SET ON PARAMETER temp_file_limit TO whinmkt_app;

-- Down Migration
-- Roles and their rights are shared by every WHIN-MKT database on the server (like the roles in
-- 1772400000200): they are kept on the way down, so another database's queries keep their limits.
SELECT 1;
