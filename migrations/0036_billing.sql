-- Billing: the details printed on invoices, the link to Stripe (once it's switched on),
-- a daily count of active members per organisation, invoices, and website enquiries.
ALTER TABLE organisations ADD COLUMN billing_name TEXT;        -- name on invoices
ALTER TABLE organisations ADD COLUMN billing_email TEXT;       -- where invoices go
ALTER TABLE organisations ADD COLUMN billing_abn TEXT;
ALTER TABLE organisations ADD COLUMN billing_address TEXT;
ALTER TABLE organisations ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE organisations ADD COLUMN stripe_subscription_id TEXT;
ALTER TABLE organisations ADD COLUMN stripe_item_id TEXT;      -- the subscription line whose quantity is the member count
ALTER TABLE organisations ADD COLUMN billing_status TEXT;      -- Stripe's subscription status: active, past_due, canceled …
ALTER TABLE organisations ADD COLUMN billed_quantity INTEGER;  -- last quantity sent to Stripe

-- Active members (linked with a current role) per organisation per day (Brisbane date)
CREATE TABLE IF NOT EXISTS usage_daily (
  org_id TEXT NOT NULL,
  day TEXT NOT NULL,
  members INTEGER NOT NULL,
  PRIMARY KEY (org_id, day)
);

-- Stripe events already handled (so a resent event does nothing twice)
CREATE TABLE IF NOT EXISTS billing_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  org_id TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,               -- Stripe invoice id
  org_id TEXT NOT NULL,
  number TEXT,
  status TEXT,                       -- draft, open, paid, uncollectible, void
  total_cents INTEGER,
  tax_cents INTEGER,
  currency TEXT,
  period_start TEXT,
  period_end TEXT,
  hosted_url TEXT,
  pdf_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS invoices_org ON invoices (org_id, created_at);

-- Messages from the website's contact form
CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  organisation TEXT,
  people TEXT,
  message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  handled_at TEXT
);
