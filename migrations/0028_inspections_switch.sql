-- Site inspections can be switched off (or back on) for each person in an organisation.
ALTER TABLE memberships ADD COLUMN inspections_enabled INTEGER NOT NULL DEFAULT 1;
