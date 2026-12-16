-- Contractor compliance (Pro): insurance, licences and inductions checked before a contractor starts
CREATE TABLE contractor_requirements (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organisations(id),
  kind        TEXT NOT NULL,              -- insurance | licence | induction | other
  name        TEXT NOT NULL,
  description TEXT,
  min_cover   INTEGER,                    -- insurance: least cover accepted, in dollars
  valid_months INTEGER,                   -- inductions: how long one lasts when no expiry is given
  trades      TEXT,                       -- JSON list of trades it applies to; NULL or [] = every contractor
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contractor_requirements_org ON contractor_requirements (org_id);

CREATE TABLE contractors (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organisations(id),
  unit_id       TEXT,                     -- the place they work at (NULL = anywhere in the organisation)
  name          TEXT NOT NULL,            -- business name
  abn           TEXT,
  trade         TEXT,
  contact_name  TEXT,
  email         TEXT,
  phone         TEXT,
  notes         TEXT,
  token         TEXT NOT NULL UNIQUE,     -- their private upload link
  link_sent_at  TEXT,
  last_upload_at TEXT,
  archived_at   TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contractors_org ON contractors (org_id);

CREATE TABLE contractor_items (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  contractor_id  TEXT NOT NULL REFERENCES contractors(id),
  requirement_id TEXT NOT NULL REFERENCES contractor_requirements(id),
  status         TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  source         TEXT NOT NULL DEFAULT 'contractor', -- contractor (upload link) | org (recorded by an admin)
  reference      TEXT,                    -- policy or licence number
  provider       TEXT,                    -- insurer or issuing body
  cover          INTEGER,                 -- dollars
  completed_on   TEXT,                    -- inductions
  expires_on     TEXT,
  note           TEXT,                    -- from the contractor
  file_key       TEXT,
  file_type      TEXT,
  file_name      TEXT,
  review_note    TEXT,
  reviewed_by    TEXT,
  reviewed_at    TEXT,
  notice_level   INTEGER NOT NULL DEFAULT 0, -- expiry notices sent: 1 = 30 days before, 2 = expired
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contractor_items_contractor ON contractor_items (contractor_id);
CREATE INDEX contractor_items_expiry ON contractor_items (status, expires_on);
