-- Organisations can ask for a monthly compliance report email (sent on the 1st)
ALTER TABLE organisations ADD COLUMN monthly_report INTEGER NOT NULL DEFAULT 0;
