-- Pilot testers SportsVIA lets sign in while sign-in links are shown on screen.
-- (Addresses in PILOT_EMAILS and ADMIN_EMAILS in wrangler.toml are allowed too.)
CREATE TABLE pilot_emails (
  email     TEXT PRIMARY KEY COLLATE NOCASE,
  added_by  TEXT REFERENCES people(id),
  added_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
