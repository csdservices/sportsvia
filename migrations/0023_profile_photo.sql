-- A profile photo the person adds themselves (shown on their passport and Digital ID check)
ALTER TABLE people ADD COLUMN photo_key TEXT;
ALTER TABLE people ADD COLUMN photo_version INTEGER NOT NULL DEFAULT 0;
