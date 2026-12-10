-- Licence keys: made in the Control Centre for a plan and a length of time, billed outside Stripe
-- (enterprise invoices, promotions). Activated by SportsVIA, or entered by the organisation's owner.
CREATE TABLE IF NOT EXISTS licence_keys (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,            -- e.g. SV-7KQ4-M2XP-9HDR
  plan TEXT NOT NULL,                   -- basic, plus, pro, enterprise
  months INTEGER NOT NULL,
  max_members INTEGER,                  -- optional limit on active members
  note TEXT,                            -- e.g. invoice number, promotion
  org_id TEXT,                          -- the organisation it's for (set when made for one, or when used)
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  activated_at TEXT,
  activated_by TEXT,
  ends_at TEXT,
  revoked_at TEXT
);
ALTER TABLE organisations ADD COLUMN licence_id TEXT;       -- the licence currently in use
ALTER TABLE organisations ADD COLUMN plan_ends_at TEXT;     -- when a licensed (or set) plan ends; NULL = no end
ALTER TABLE organisations ADD COLUMN suspended_at TEXT;     -- deactivated by SportsVIA
ALTER TABLE organisations ADD COLUMN suspended_reason TEXT;
