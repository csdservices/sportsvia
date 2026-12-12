-- Locations can belong to a region the organisation names (e.g. North Brisbane)
ALTER TABLE org_units ADD COLUMN region TEXT;
-- Organisations can require two-step sign-in for everyone using their portal
ALTER TABLE organisations ADD COLUMN require_two_step INTEGER NOT NULL DEFAULT 0;
-- Organisations can give the organisation and each location, business and club their own code (e.g. NL-LTS-01)
ALTER TABLE org_units ADD COLUMN code TEXT;
ALTER TABLE organisations ADD COLUMN code TEXT;
