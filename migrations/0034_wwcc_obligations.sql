-- State Working with Children Check obligations for organisations, and an exemptions register.
-- Steps an organisation records per person: VIC WWC Connect, TAS RWVP add/remove, NSW OCG verification.
CREATE TABLE wwcc_steps (
  membership_id TEXT NOT NULL,
  step          TEXT NOT NULL,          -- vic_connect | tas_added | tas_removed | nsw_verified
  done_on       TEXT NOT NULL,          -- the date it was done (YYYY-MM-DD)
  done_by       TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (membership_id, step)
);
-- People working without a check because an exemption applies (QLD requires a separate register of these)
CREATE TABLE wwcc_exemptions (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  reason        TEXT NOT NULL,
  state         TEXT,                   -- the state it applies in; NULL = wherever the person's roles are
  start_date    TEXT NOT NULL,
  end_date      TEXT,
  note          TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at    TEXT,
  removed_by    TEXT
);
CREATE INDEX idx_wwcc_exemptions_membership ON wwcc_exemptions (membership_id);
CREATE INDEX idx_wwcc_exemptions_org ON wwcc_exemptions (org_id);
