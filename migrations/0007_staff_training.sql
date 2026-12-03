-- Two kinds of item: formal qualifications (made by SportsVIA) and staff training
-- (made by one organisation, which records completions itself).
ALTER TABLE qualification_types ADD COLUMN kind TEXT NOT NULL DEFAULT 'qualification';
ALTER TABLE qualification_types ADD COLUMN created_by TEXT;
ALTER TABLE qualification_types ADD COLUMN archived_at TEXT;

-- Who created a record: the staff member (upload) or an organisation (training completion)
ALTER TABLE qualification_records ADD COLUMN source TEXT NOT NULL DEFAULT 'staff';
ALTER TABLE qualification_records ADD COLUMN recorded_by_org TEXT REFERENCES organisations(id);
