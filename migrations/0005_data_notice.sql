-- When the person agreed to the data notice, and which version of it.
ALTER TABLE people ADD COLUMN data_notice_version TEXT;
ALTER TABLE people ADD COLUMN data_notice_at TEXT;
