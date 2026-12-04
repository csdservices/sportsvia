-- Self-serve sign-up: free trial, plans and leaving (see src/plans.js).
-- Organisations set up by SportsVIA keep account_status NULL and are unaffected.
ALTER TABLE organisations ADD COLUMN account_status TEXT;      -- NULL, 'trial', 'active', 'leaving', 'closed'
ALTER TABLE organisations ADD COLUMN plan TEXT;                -- 'basic', 'plus', 'pro', 'enterprise'
ALTER TABLE organisations ADD COLUMN billing_cycle TEXT;       -- 'monthly' or 'annual'
ALTER TABLE organisations ADD COLUMN trial_ends_at TEXT;
ALTER TABLE organisations ADD COLUMN plan_chosen_at TEXT;
ALTER TABLE organisations ADD COLUMN read_only_until TEXT;     -- when an organisation that chose to leave closes
ALTER TABLE organisations ADD COLUMN closed_at TEXT;
ALTER TABLE organisations ADD COLUMN signup_by TEXT;           -- person who started the trial
ALTER TABLE organisations ADD COLUMN trial_notice INTEGER NOT NULL DEFAULT 0; -- last trial reminder sent: 7, 2 or 0 days left
