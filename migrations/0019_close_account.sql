-- Closed accounts: the person's own passport is deleted; organisations keep what they reviewed
ALTER TABLE people ADD COLUMN closed_at TEXT;
