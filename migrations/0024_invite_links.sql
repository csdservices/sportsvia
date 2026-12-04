-- A secret link an organisation can share with someone it invited (works before email is set up)
ALTER TABLE memberships ADD COLUMN invite_token TEXT;
CREATE UNIQUE INDEX idx_memberships_invite_token ON memberships(invite_token);
