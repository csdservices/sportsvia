-- The name an organisation typed when inviting someone (shown until they sign up)
ALTER TABLE memberships ADD COLUMN invited_name TEXT;

-- What the automated assistant read from a certificate photo
CREATE TABLE ai_reads (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id),
  qual_type_id TEXT,
  result      TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_ai_reads_person ON ai_reads(person_id, created_at);
-- Kept with the record, so SportsVIA reviewers can compare
ALTER TABLE qualification_records ADD COLUMN auto_read TEXT;
