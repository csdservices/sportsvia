-- Control Centre: notes and follow-up tasks on organisations, invoices sent outside Stripe,
-- SportsVIA's own business details (printed on invoices), announcements, and leads.
CREATE TABLE IF NOT EXISTS org_notes (
  id TEXT PRIMARY KEY,
  org_id TEXT,                  -- NULL for a general task
  kind TEXT NOT NULL DEFAULT 'note', -- 'note' or 'task'
  body TEXT NOT NULL,
  due_on TEXT,                  -- tasks: YYYY-MM-DD
  done_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS org_notes_org ON org_notes (org_id, created_at);

CREATE TABLE IF NOT EXISTS sv_invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,  -- SV-0001
  org_id TEXT,
  bill_to TEXT,                 -- name and address printed on the invoice
  licence_id TEXT,
  lines TEXT NOT NULL,          -- JSON [{description, quantity, unitCents}]
  subtotal_cents INTEGER NOT NULL,
  gst_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  issued_on TEXT NOT NULL,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', -- draft, sent, paid, void
  sent_at TEXT,
  paid_on TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sv_invoices_org ON sv_invoices (org_id, issued_on);

CREATE TABLE IF NOT EXISTS sv_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  audience TEXT NOT NULL,       -- 'admins' (organisation owners and admins) or 'everyone' (every passport)
  sent_to INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Website enquiries become leads
ALTER TABLE enquiries ADD COLUMN stage TEXT NOT NULL DEFAULT 'new'; -- new, contacted, demo, trial, won, lost
ALTER TABLE enquiries ADD COLUMN org_id TEXT;
ALTER TABLE enquiries ADD COLUMN notes TEXT;
