-- Cropped evidence: the original upload is kept for the audit trail
ALTER TABLE documents ADD COLUMN original_key TEXT;
ALTER TABLE documents ADD COLUMN cropped_by TEXT;
ALTER TABLE documents ADD COLUMN cropped_at TEXT;
