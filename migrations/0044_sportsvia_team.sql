-- SportsVIA team: roles made of permissions, each staff member has one role
CREATE TABLE IF NOT EXISTS sv_roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  perms TEXT NOT NULL,            -- JSON list of permission keys
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO sv_roles (id, name, perms, builtin) VALUES
  ('owner', 'Owner', '["check","customers","support","sales","billing","system","team"]', 1),
  ('checker', 'Checker', '["check"]', 1),
  ('support', 'Support', '["customers","support"]', 1),
  ('sales', 'Sales and billing', '["customers","sales","billing"]', 1);
ALTER TABLE people ADD COLUMN platform_role TEXT;
UPDATE people SET platform_role = 'owner' WHERE is_platform_admin = 1;
-- Staff added before they have a SportsVIA account: their role is applied when they first sign in
CREATE TABLE IF NOT EXISTS sv_team_invites (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  invited_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
