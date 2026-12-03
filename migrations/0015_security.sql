-- Two-step sign-in for SportsVIA admins
ALTER TABLE people ADD COLUMN totp_secret TEXT;
ALTER TABLE people ADD COLUMN totp_enabled_at TEXT;
ALTER TABLE people ADD COLUMN recovery_codes TEXT;
ALTER TABLE sessions ADD COLUMN mfa_at TEXT;

-- Rate limits (sign-in requests, code attempts)
CREATE TABLE rate_events (
  key  TEXT NOT NULL,
  at   TEXT NOT NULL
);
CREATE INDEX idx_rate_events ON rate_events(key, at);

-- Finding recent views of a record quickly
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id, action);
