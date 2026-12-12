-- One-time codes for big structure changes (moving a business or club, changing a location's state)
CREATE TABLE IF NOT EXISTS change_codes (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS change_codes_person ON change_codes (person_id, purpose);
