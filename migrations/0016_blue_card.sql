-- Working with Children Checks by state. QLD = Blue Card (links and notices apply).
ALTER TABLE qualification_types ADD COLUMN wwcc_state TEXT;
UPDATE qualification_types SET wwcc_state = 'QLD' WHERE id IN ('wwcc_paid', 'wwcc_volunteer');

-- The organisation has linked this person in the Blue Card Services Organisation Portal
CREATE TABLE bluecard_links (
  org_id       TEXT NOT NULL REFERENCES organisations(id),
  person_id    TEXT NOT NULL REFERENCES people(id),
  linked_on    TEXT NOT NULL,
  linked_by    TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  unlinked_on  TEXT,
  unlinked_by  TEXT,
  PRIMARY KEY (org_id, person_id)
);

-- A suspension or cancellation notice from Blue Card Services, recorded by the organisation.
-- Seen only by that organisation's admins, SportsVIA and the card holder.
CREATE TABLE bluecard_notices (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES organisations(id),
  person_id    TEXT NOT NULL REFERENCES people(id),
  kind         TEXT NOT NULL CHECK (kind IN ('suspended', 'cancelled')),
  notice_date  TEXT NOT NULL,
  note         TEXT,
  reported_by  TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  cleared_at   TEXT,
  cleared_by   TEXT,
  clear_note   TEXT
);
CREATE INDEX idx_bc_notices ON bluecard_notices(org_id, person_id, cleared_at);

-- SportsVIA reviewer checked the card on the official validity checker
ALTER TABLE qualification_records ADD COLUMN validity_checked_at TEXT;
ALTER TABLE qualification_records ADD COLUMN validity_checked_by TEXT;
