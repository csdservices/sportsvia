-- Support requests: people and organisations ask SportsVIA for help; SportsVIA replies from the Control Centre.
CREATE TABLE IF NOT EXISTS support_requests (
  id            TEXT PRIMARY KEY,
  seq           INTEGER NOT NULL UNIQUE,          -- shown as the request ID, e.g. SR-1042
  person_id     TEXT NOT NULL,                    -- who asked
  org_id        TEXT,                             -- for an organisation (NULL = their own passport)
  topic         TEXT NOT NULL,
  subject       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open',     -- open | in_progress | waiting | resolved
  priority      TEXT NOT NULL DEFAULT 'normal',   -- normal | high
  assigned_to   TEXT,                             -- SportsVIA team member
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at   TEXT,
  unread_customer INTEGER NOT NULL DEFAULT 0,     -- replies from SportsVIA not yet seen
  unread_staff    INTEGER NOT NULL DEFAULT 1      -- messages from the customer not yet seen
);
CREATE INDEX IF NOT EXISTS idx_support_person ON support_requests(person_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_support_org ON support_requests(org_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_support_status ON support_requests(status, updated_at);
CREATE TABLE IF NOT EXISTS support_messages (
  id            TEXT PRIMARY KEY,
  request_id    TEXT NOT NULL,
  author_id     TEXT,
  from_staff    INTEGER NOT NULL DEFAULT 0,
  internal      INTEGER NOT NULL DEFAULT 0,       -- SportsVIA-only note
  body          TEXT,
  photo_key     TEXT,
  photo_type    TEXT,
  event         TEXT,                             -- status changes shown in the thread, e.g. 'resolved'
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_support_msgs ON support_messages(request_id, created_at);
