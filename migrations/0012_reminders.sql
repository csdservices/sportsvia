-- Every email SportsVIA sends (or would send, before email is set up).
-- This is also the reminder history organisations see.
CREATE TABLE email_log (
  id           TEXT PRIMARY KEY,
  to_email     TEXT NOT NULL,
  person_id    TEXT REFERENCES people(id),
  org_id       TEXT REFERENCES organisations(id),   -- set for organisation emails (manual reminders, digests)
  org_ids      TEXT,                                  -- JSON: organisations an automatic reminder is relevant to
  kind         TEXT NOT NULL,                         -- expiry | manual | org_digest
  subject      TEXT NOT NULL,
  items        TEXT,                                  -- JSON list of what the email was about
  status       TEXT NOT NULL,                         -- sent | not_sent | failed
  error        TEXT,
  provider_id  TEXT,
  sent_by      TEXT REFERENCES people(id),            -- NULL = sent automatically
  for_day      TEXT,                                  -- the Brisbane date the email belongs to
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_email_log_person ON email_log(person_id, created_at);
CREATE INDEX idx_email_log_org ON email_log(org_id, created_at);
CREATE INDEX idx_email_log_day ON email_log(kind, for_day);

-- So each expiry reminder goes out once (30, 7, 3 days, on the day, then every 3 days)
CREATE TABLE reminder_marks (
  record_id  TEXT NOT NULL REFERENCES qualification_records(id),
  mark       TEXT NOT NULL,
  sent_on    TEXT NOT NULL,
  PRIMARY KEY (record_id, mark)
);

-- When organisation admins hear about expired qualifications
ALTER TABLE organisations ADD COLUMN notify_frequency TEXT NOT NULL DEFAULT 'weekly';  -- daily | weekly | off
ALTER TABLE organisations ADD COLUMN notify_weekday INTEGER NOT NULL DEFAULT 1;        -- 0 Sunday … 6 Saturday
ALTER TABLE organisations ADD COLUMN notify_expiring INTEGER NOT NULL DEFAULT 1;       -- also list what expires within 30 days

-- Staff can turn off automatic reminders (organisations can still send one)
ALTER TABLE people ADD COLUMN email_reminders INTEGER NOT NULL DEFAULT 1;
