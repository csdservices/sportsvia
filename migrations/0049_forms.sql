-- Forms (Plus plan): organisations set up report forms (incident, child safe, maintenance, their own),
-- staff and the public fill them in, and managers work each report through to closed.
CREATE TABLE org_forms (
  id                 TEXT PRIMARY KEY,
  org_id             TEXT NOT NULL REFERENCES organisations(id),
  template           TEXT,                      -- 'incident', 'child_safe', 'maintenance', or NULL for the organisation's own
  title              TEXT NOT NULL,
  description        TEXT,
  prefix             TEXT NOT NULL,             -- for report numbers, e.g. INC → INC-0001
  icon_emoji         TEXT,
  icon_color         TEXT,
  fields             TEXT NOT NULL,             -- JSON [{id, kind, label, help, required, options, showIf, stage: 'report'|'review'}]
  anonymous          TEXT NOT NULL DEFAULT 'off', -- off | optional | always
  public_token       TEXT,                      -- a link anyone can report with (no sign-in); NULL = off
  unit_id            TEXT,                      -- who can report: people with a role here (NULL = anywhere in the organisation)
  audience_positions TEXT,                      -- JSON array of position ids; empty = everyone with a role
  handle_mode        TEXT NOT NULL DEFAULT 'place', -- place (admins for the place + organisation admins) | org (organisation admins) | people (only the people named)
  handler_ids        TEXT,                      -- JSON array of person ids, for handle_mode 'people'
  active             INTEGER NOT NULL DEFAULT 1,
  created_by         TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at        TEXT
);
CREATE INDEX idx_org_forms_org ON org_forms(org_id);
CREATE UNIQUE INDEX idx_org_forms_public ON org_forms(public_token) WHERE public_token IS NOT NULL;

CREATE TABLE form_reports (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES organisations(id),
  form_id          TEXT NOT NULL REFERENCES org_forms(id),
  ref              TEXT NOT NULL,               -- INC-0001
  seq              INTEGER NOT NULL,
  unit_id          TEXT,                        -- where it happened
  status           TEXT NOT NULL DEFAULT 'new', -- new | in_progress | closed
  priority         TEXT NOT NULL DEFAULT 'normal', -- low | normal | high | urgent
  summary          TEXT,                        -- a line for lists, from the first answers
  fields           TEXT NOT NULL,               -- the form's questions when it was sent (later edits don't change old reports)
  answers          TEXT NOT NULL,               -- JSON {fieldId: value}
  review           TEXT,                        -- JSON {fieldId: value}, filled in by managers
  person_id        TEXT,                        -- who sent it (NULL when anonymous or from the public link)
  reporter_name    TEXT,                        -- given on the public link (optional)
  reporter_contact TEXT,                        -- given on the public link (optional)
  anonymous        INTEGER NOT NULL DEFAULT 0,
  source           TEXT NOT NULL DEFAULT 'passport', -- passport | public | portal
  follow_hash      TEXT,                        -- anonymous and public reporters follow up with a code
  logged_by        TEXT,                        -- a manager who entered it for someone (source 'portal')
  assigned_to      TEXT,
  outcome          TEXT,                        -- what was done, when closed
  closed_at        TEXT,
  closed_by        TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_form_reports_org ON form_reports(org_id, status);
CREATE INDEX idx_form_reports_person ON form_reports(person_id);
CREATE UNIQUE INDEX idx_form_reports_ref ON form_reports(org_id, ref);

-- The report's history: notes, messages with the reporter, status changes
CREATE TABLE form_report_events (
  id         TEXT PRIMARY KEY,
  report_id  TEXT NOT NULL REFERENCES form_reports(id),
  kind       TEXT NOT NULL,                     -- note (internal) | to_reporter | from_reporter | status | assigned | priority | review
  body       TEXT,
  detail     TEXT,                              -- JSON
  by_person  TEXT,                              -- NULL for an anonymous or public reporter
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_form_report_events ON form_report_events(report_id);

-- Photos sent with a report
CREATE TABLE form_report_files (
  id           TEXT PRIMARY KEY,
  report_id    TEXT NOT NULL REFERENCES form_reports(id),
  field_id     TEXT,
  storage_key  TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_form_report_files ON form_report_files(report_id);

-- Which reports a handler has opened (for "new to you" dots)
CREATE TABLE form_report_seen (
  report_id  TEXT NOT NULL,
  person_id  TEXT NOT NULL,
  seen_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (report_id, person_id)
);
