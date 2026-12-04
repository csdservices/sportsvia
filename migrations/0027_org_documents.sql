-- Policies and documents an organisation shares with its staff, and who has confirmed reading them.
CREATE TABLE org_documents (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES organisations(id),
  unit_id          TEXT,                     -- for one site / sport / club (NULL = whole organisation)
  title            TEXT NOT NULL,
  category         TEXT NOT NULL DEFAULT 'policy',  -- policy, procedure, form, guide, other
  description      TEXT,
  filename         TEXT NOT NULL,
  content_type     TEXT NOT NULL,
  size             INTEGER NOT NULL DEFAULT 0,
  storage_key      TEXT NOT NULL,
  audience_positions TEXT,                   -- JSON array of position ids; empty = everyone with a role there
  must_read        INTEGER NOT NULL DEFAULT 0, -- staff are asked to confirm they've read it
  version          INTEGER NOT NULL DEFAULT 1, -- a new file asks everyone to read it again
  review_date      TEXT,                     -- when the organisation plans to review it
  created_by       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at      TEXT
);
CREATE INDEX idx_org_documents_org ON org_documents(org_id);
CREATE TABLE document_reads (
  document_id  TEXT NOT NULL REFERENCES org_documents(id),
  person_id    TEXT NOT NULL REFERENCES people(id),
  version      INTEGER NOT NULL,
  read_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (document_id, person_id, version)
);
