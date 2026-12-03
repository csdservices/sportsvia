-- Organisation branding
ALTER TABLE organisations ADD COLUMN accent_color TEXT;
ALTER TABLE organisations ADD COLUMN logo_key TEXT;
ALTER TABLE organisations ADD COLUMN logo_type TEXT;
ALTER TABLE organisations ADD COLUMN logo_version INTEGER NOT NULL DEFAULT 0;

-- Roles created or edited by organisations
ALTER TABLE positions ADD COLUMN created_by TEXT;
ALTER TABLE positions ADD COLUMN updated_at TEXT;

-- Organisations can't add qualifications themselves; they ask SportsVIA
CREATE TABLE qualification_requests (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organisations(id),
  requested_by  TEXT NOT NULL REFERENCES people(id),
  name          TEXT NOT NULL,
  details       TEXT,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','added','declined')),
  response      TEXT,
  qual_type_id  TEXT REFERENCES qualification_types(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at   TEXT,
  resolved_by   TEXT REFERENCES people(id)
);
CREATE INDEX idx_qual_requests_org ON qualification_requests(org_id, status);
