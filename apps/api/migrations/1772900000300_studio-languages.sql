-- Up Migration

-- M23-07 more Indian languages: studio pieces may be written in Tamil, Telugu, Bengali, Marathi,
-- Gujarati, Kannada and Malayalam besides English, Arabic and Hindi (the app's own screens stay in
-- EN/AR/HI; templates stay EN/AR/HI).

ALTER TABLE studio.pieces DROP CONSTRAINT pieces_language_check;
ALTER TABLE studio.pieces ADD CONSTRAINT pieces_language_check CHECK (language IN ('en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'));

-- Down Migration
ALTER TABLE studio.pieces DROP CONSTRAINT pieces_language_check;
ALTER TABLE studio.pieces ADD CONSTRAINT pieces_language_check CHECK (language IN ('en', 'ar', 'hi'));
