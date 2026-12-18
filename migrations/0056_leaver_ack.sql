-- Someone unlinked themselves: the organisation must acknowledge it (typed CONFIRM) before the alert clears
ALTER TABLE memberships ADD COLUMN left_ack_at TEXT;
ALTER TABLE memberships ADD COLUMN left_ack_by TEXT REFERENCES people(id);
-- People who left before this existed don't need acknowledging
UPDATE memberships SET left_ack_at = ended_at WHERE status = 'ended';
