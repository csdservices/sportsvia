-- The organisation finished (or chose to stop) the Getting started checklist: hidden for all its admins
ALTER TABLE organisations ADD COLUMN setup_done_at TEXT;
