-- Site inspections: equipment an organisation checks daily, weekly or monthly, and each inspection staff submit.
CREATE TABLE equipment (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES organisations(id),
  unit_id          TEXT,                       -- the site / sport / club it belongs to (NULL = whole organisation)
  name             TEXT NOT NULL,
  location         TEXT,                       -- where exactly, e.g. "Pool deck, north end"
  frequency        TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  questions        TEXT NOT NULL,              -- JSON [{id, text, kind: 'yesno'|'text', good: 'yes'|'no'}]
  assign_positions TEXT,                       -- JSON array of position ids (roles responsible)
  assign_people    TEXT,                       -- JSON array of membership ids (people responsible)
  photo_key        TEXT,
  photo_version    INTEGER NOT NULL DEFAULT 0,
  archived_at      TEXT,
  created_by       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT
);
CREATE INDEX idx_equipment_org ON equipment(org_id);
CREATE TABLE inspections (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organisations(id),
  equipment_id  TEXT NOT NULL REFERENCES equipment(id),
  period        TEXT NOT NULL,                 -- '2026-12-05' (daily), 'W2026-11-30' (week starting Monday), '2026-12' (monthly)
  person_id     TEXT REFERENCES people(id),
  answers       TEXT NOT NULL,                 -- JSON [{q, kind, good, a, ok}] as asked at the time
  flags         INTEGER NOT NULL DEFAULT 0,    -- how many answers weren't right
  note          TEXT,
  photo_key     TEXT,
  submitted_at  TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at   TEXT,
  resolved_by   TEXT REFERENCES people(id),
  resolve_note  TEXT
);
CREATE INDEX idx_inspections_equipment ON inspections(equipment_id, period);
CREATE INDEX idx_inspections_org ON inspections(org_id, submitted_at);
