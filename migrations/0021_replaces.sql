-- A new certificate uploaded to update an earlier one (the earlier one is kept as history)
ALTER TABLE qualification_records ADD COLUMN replaces_id TEXT;
