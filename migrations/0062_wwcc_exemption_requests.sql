-- Staff claim a Working with Children Check exemption in their passport; their organisation approves it
-- into the exemptions register (wwcc_exemptions) or declines it with a reason.
CREATE TABLE wwcc_exemption_requests (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  membership_id  TEXT NOT NULL,
  person_id      TEXT NOT NULL,
  state          TEXT NOT NULL,
  kind           TEXT NOT NULL,        -- key in public/wwccexempt.js
  reason         TEXT NOT NULL,        -- exemptions register reason
  details        TEXT,
  number         TEXT,
  end_date       TEXT,
  file_key       TEXT,
  file_type      TEXT,
  file_name      TEXT,
  status         TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | declined | withdrawn
  decided_by     TEXT,
  decided_at     TEXT,
  decline_reason TEXT,
  exemption_id   TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_wwcc_exreq_org ON wwcc_exemption_requests (org_id, status);
CREATE INDEX idx_wwcc_exreq_person ON wwcc_exemption_requests (person_id);
