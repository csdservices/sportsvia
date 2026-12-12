-- One compliance snapshot per organisation per day (for the "Compliance over time" chart in Reports).
-- Recorded when the organisation's member list is loaded, so it costs nothing extra.
CREATE TABLE IF NOT EXISTS compliance_daily (
  org_id      TEXT NOT NULL,
  day         TEXT NOT NULL,
  members     INTEGER NOT NULL,
  compliant   INTEGER NOT NULL,
  due_soon    INTEGER NOT NULL,
  PRIMARY KEY (org_id, day)
);
