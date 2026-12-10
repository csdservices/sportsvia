-- Equipment checks done with no signal: submitted_at keeps the time the check was done on the phone,
-- synced_at is when it reached SportsVIA (NULL when it was sent straight away).
ALTER TABLE inspections ADD COLUMN synced_at TEXT;
