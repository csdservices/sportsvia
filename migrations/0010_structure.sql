-- An organisation's structure: sites, sports and clubs, nested as the
-- organisation likes (a sport or club can sit under a site or directly
-- under the organisation). Users sit at the bottom, through their roles.
CREATE TABLE org_units (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES organisations(id),
  parent_id    TEXT REFERENCES org_units(id),
  kind         TEXT NOT NULL CHECK (kind IN ('site','sport','club')),
  name         TEXT NOT NULL,
  created_by   TEXT REFERENCES people(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at  TEXT
);
CREATE INDEX idx_units_org ON org_units(org_id);

-- Where a role is held, e.g. LTS Instructor at Kallangur > Swimming (NULL = whole organisation)
ALTER TABLE appointments ADD COLUMN unit_id TEXT REFERENCES org_units(id);

-- Which part an admin or approver looks after (NULL = whole organisation)
ALTER TABLE org_users ADD COLUMN unit_id TEXT REFERENCES org_units(id);
