-- South Australia: SportsVIA checks the Certificate of Interrogation an organisation uploads before the step counts as done.
-- sv_status: 'pending' (with SportsVIA), 'verified', 'rejected' (sv_note says why). NULL for steps SportsVIA doesn't check.
ALTER TABLE wwcc_steps ADD COLUMN sv_status TEXT;
ALTER TABLE wwcc_steps ADD COLUMN sv_by TEXT;
ALTER TABLE wwcc_steps ADD COLUMN sv_at TEXT;
ALTER TABLE wwcc_steps ADD COLUMN sv_note TEXT;
-- Certificates already uploaded go to SportsVIA for checking
UPDATE wwcc_steps SET sv_status = 'pending' WHERE step = 'sa_verified' AND file_key IS NOT NULL;
