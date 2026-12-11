-- Up Migration

-- M23-10 auto-accessibility: generated images and videos get alt text in EN/AR/HI and the content's
-- language as an AI suggestion the person accepts, changes or dismisses (with 30 s to undo: the
-- previous value is kept until then), and a video can carry a WebVTT captions track.

ALTER TABLE studio.media
  ADD COLUMN alt jsonb CHECK (alt IS NULL OR (jsonb_typeof(alt) = 'object' AND length(alt::text) <= 4000)),
  ADD COLUMN alt_state text CHECK (alt_state IN ('suggested', 'accepted', 'edited', 'dismissed')),
  ADD COLUMN alt_previous jsonb CHECK (alt_previous IS NULL OR (jsonb_typeof(alt_previous) = 'object' AND length(alt_previous::text) <= 4200)),
  ADD COLUMN alt_changed_at timestamptz;

ALTER TABLE studio.media_files DROP CONSTRAINT media_files_content_type_check;
ALTER TABLE studio.media_files ADD CONSTRAINT media_files_content_type_check
  CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'audio/wav', 'audio/mpeg', 'text/vtt'));

-- Down Migration
DELETE FROM studio.media_files WHERE content_type = 'text/vtt';
ALTER TABLE studio.media_files DROP CONSTRAINT media_files_content_type_check;
ALTER TABLE studio.media_files ADD CONSTRAINT media_files_content_type_check
  CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'audio/wav', 'audio/mpeg'));
ALTER TABLE studio.media DROP COLUMN alt_changed_at, DROP COLUMN alt_previous, DROP COLUMN alt_state, DROP COLUMN alt;
