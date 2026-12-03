-- SportsVIA database schema (Cloudflare D1 / SQLite)
-- Dates are ISO strings: 'YYYY-MM-DD' for calendar dates, full ISO for timestamps.
-- Rules (expiry rules, requirement rules) are stored as JSON so new rule types
-- can be added without changing the schema.

PRAGMA foreign_keys = ON;

-- Organisations using SportsVIA (e.g. Genesis Sport & Aquatics)
CREATE TABLE organisations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Catalogue of qualification types.
-- org_id NULL  = shared across every organisation (CPR, Blue Card...)
-- org_id set   = belongs to one organisation only (e.g. GCC Annual Compliance Update)
CREATE TABLE qualification_types (
  id                  TEXT PRIMARY KEY,
  org_id              TEXT REFERENCES organisations(id),
  name                TEXT NOT NULL,
  category            TEXT NOT NULL,
  unit_code           TEXT,
  expiry_rule         TEXT NOT NULL,          -- JSON, see src/engine.js
  evidence            TEXT NOT NULL,          -- what the staff member must upload
  evidence_documents  INTEGER NOT NULL DEFAULT 1,
  approved_providers  TEXT,                   -- JSON array of strings
  needs_membership    TEXT,                   -- e.g. 'Tennis Australia'
  allows_provisional  INTEGER NOT NULL DEFAULT 0, -- e.g. Blue Card approval email
  note                TEXT,
  active              INTEGER NOT NULL DEFAULT 1
);

-- Positions an organisation employs people in
CREATE TABLE positions (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organisations(id),
  department  TEXT NOT NULL,
  name        TEXT NOT NULL,
  notes       TEXT,                           -- JSON array of strings
  active      INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, name)
);

-- What each position requires.
-- rule JSON forms:  "cpr"  |  {"any_of":[...]}  |  {"qual":"x","when":"once_employed"}  |  {"free_text":"..."}
CREATE TABLE position_requirements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  position_id  TEXT NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  level        TEXT NOT NULL CHECK (level IN ('mandatory','desired')),
  rule         TEXT NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_requirements_position ON position_requirements(position_id);

-- Staff members, coaches, volunteers
CREATE TABLE people (
  id           TEXT PRIMARY KEY,               -- random, never shown
  public_id    TEXT NOT NULL UNIQUE,           -- shown on the Digital ID, e.g. SV-4821-7730
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  given_name   TEXT NOT NULL,
  family_name  TEXT NOT NULL,
  is_platform_admin INTEGER NOT NULL DEFAULT 0, -- SportsVIA verifier
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A person holding a position at an organisation
CREATE TABLE appointments (
  id           TEXT PRIMARY KEY,
  person_id    TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  org_id       TEXT NOT NULL REFERENCES organisations(id),
  position_id  TEXT NOT NULL REFERENCES positions(id),
  start_date   TEXT NOT NULL,
  end_date     TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_appointments_person ON appointments(person_id);

-- A qualification a person has submitted
CREATE TABLE qualification_records (
  id                 TEXT PRIMARY KEY,
  person_id          TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  qual_type_id       TEXT NOT NULL REFERENCES qualification_types(id),
  licence_number     TEXT,                    -- never shown in full on public pages
  provider           TEXT,
  issue_date         TEXT,
  expiry_date        TEXT,                    -- printed expiry, overrides the calculated one
  last_update_date   TEXT,                    -- annual update (e.g. Pool Lifeguard)
  membership_expiry  TEXT,                    -- e.g. Tennis Australia membership
  status             TEXT NOT NULL DEFAULT 'submitted'
                     CHECK (status IN ('submitted','provisional','verified','rejected','withdrawn')),
  review_note        TEXT,
  reviewed_by        TEXT REFERENCES people(id),
  reviewed_at        TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_records_person ON qualification_records(person_id);
CREATE INDEX idx_records_status ON qualification_records(status);

-- Evidence files (stored in Cloudflare R2; this table holds the pointer)
CREATE TABLE documents (
  id            TEXT PRIMARY KEY,
  record_id     TEXT NOT NULL REFERENCES qualification_records(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL,
  filename      TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  uploaded_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Magic-link sign-in
CREATE TABLE login_tokens (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL COLLATE NOCASE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Who did what, when (approvals, rejections, uploads, ID scans)
CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  detail     TEXT,
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
