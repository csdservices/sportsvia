-- Checklists: a flow of tasks (e.g. Opening, Closing) pushed to staff. They use the same schedule, due-by time,
-- assignment, reminders, offline use and history as equipment checks.
ALTER TABLE equipment ADD COLUMN kind TEXT NOT NULL DEFAULT 'equipment'; -- 'equipment' or 'checklist'
