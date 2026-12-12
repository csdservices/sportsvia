-- How staff work through a checklist: 'list' (all tasks on one page) or 'steps' (one task per screen)
ALTER TABLE equipment ADD COLUMN flow TEXT NOT NULL DEFAULT 'list';
