-- Organisations link members (paid, per member), assign roles, and approve
-- qualifications for themselves. SportsVIA also checks every qualification.
-- A qualification only counts towards an organisation's compliance tick
-- when BOTH SportsVIA has verified it AND that organisation has approved it.

-- People who run an organisation's account
CREATE TABLE org_users (
  org_id      TEXT NOT NULL REFERENCES organisations(id),
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner','admin','approver')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, person_id)
);

-- A person linked to an organisation. The organisation invites, the person
-- accepts. Active memberships are what the organisation pays for.
CREATE TABLE memberships (
  id                  TEXT PRIMARY KEY,
  org_id              TEXT NOT NULL REFERENCES organisations(id),
  person_id           TEXT REFERENCES people(id),     -- NULL until the invited email signs up
  email               TEXT NOT NULL COLLATE NOCASE,
  status              TEXT NOT NULL CHECK (status IN ('invited','active','declined','ended')),
  proposed_positions  TEXT,                           -- JSON array of position ids offered with the invite
  invited_by          TEXT REFERENCES people(id),
  invited_at          TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at        TEXT,
  ended_at            TEXT,
  ended_by            TEXT REFERENCES people(id)
);
CREATE INDEX idx_memberships_org ON memberships(org_id, status);
CREATE INDEX idx_memberships_person ON memberships(person_id, status);
CREATE INDEX idx_memberships_email ON memberships(email, status);

-- Roles are now assigned by the organisation, inside a membership
ALTER TABLE appointments ADD COLUMN membership_id TEXT REFERENCES memberships(id);
ALTER TABLE appointments ADD COLUMN assigned_by TEXT REFERENCES people(id);

-- An organisation's decision on one of a member's qualifications.
-- The latest row per (record, organisation) is the current decision; older
-- rows are kept as history (who approved what, when).
CREATE TABLE record_approvals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id   TEXT NOT NULL REFERENCES qualification_records(id) ON DELETE CASCADE,
  org_id      TEXT NOT NULL REFERENCES organisations(id),
  decision    TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  note        TEXT,
  decided_by  TEXT NOT NULL REFERENCES people(id),
  decided_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_approvals_record ON record_approvals(record_id, org_id);
