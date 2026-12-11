-- Up Migration

-- M22-01 review fix round 1: a reconnect must not change the live connection before it succeeds.
-- The mode and settings typed when an OAuth connect starts wait here until the callback finishes;
-- only then are they applied (settings merged into the current ones).
ALTER TABLE integrations.hub_connections
  ADD COLUMN pending_connect jsonb CHECK (pending_connect IS NULL OR jsonb_typeof(pending_connect) = 'object');

-- Down Migration
ALTER TABLE integrations.hub_connections DROP COLUMN pending_connect;
