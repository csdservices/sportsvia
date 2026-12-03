-- In-app notifications (the bell). audience: staff (passport), org (organisation portal), sportsvia (admin)
CREATE TABLE notifications (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  audience    TEXT NOT NULL DEFAULT 'staff',
  org_id      TEXT,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  link        TEXT,
  tone        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  read_at     TEXT
);
CREATE INDEX idx_notifications_person ON notifications(person_id, audience, created_at);
