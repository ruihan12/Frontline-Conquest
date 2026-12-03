-- New accounts start at 400 (was 1000). Existing ratings are left as they are.
ALTER TABLE ratings ALTER COLUMN elo SET DEFAULT 400;
UPDATE schema_version SET version = 5 WHERE version < 5;
