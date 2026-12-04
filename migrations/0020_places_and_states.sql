-- Addresses: the state decides which state's version of a qualification a role needs
ALTER TABLE organisations ADD COLUMN address_street TEXT;
ALTER TABLE organisations ADD COLUMN address_suburb TEXT;
ALTER TABLE organisations ADD COLUMN address_state TEXT;
ALTER TABLE organisations ADD COLUMN address_postcode TEXT;
ALTER TABLE org_units ADD COLUMN address_street TEXT;
ALTER TABLE org_units ADD COLUMN address_suburb TEXT;
ALTER TABLE org_units ADD COLUMN address_state TEXT;
ALTER TABLE org_units ADD COLUMN address_postcode TEXT;
-- The unit's own state, or the nearest one above it (kept up to date by the app)
ALTER TABLE org_units ADD COLUMN effective_state TEXT;

-- Qualification families (state versions of the same thing) and where each is valid
ALTER TABLE qualification_types ADD COLUMN family TEXT;
ALTER TABLE qualification_types ADD COLUMN family_label TEXT;
ALTER TABLE qualification_types ADD COLUMN states TEXT;
UPDATE qualification_types SET family = 'wwcc_paid', family_label = 'Working with Children Check (paid)', states = '["QLD"]' WHERE id = 'wwcc_paid';
UPDATE qualification_types SET family = 'wwcc_volunteer', family_label = 'Working with Children Check (volunteer)', states = '["QLD"]' WHERE id = 'wwcc_volunteer';

-- Roles now ask for "the Working with Children Check for where the role is"
UPDATE position_requirements SET rule = '{"family":"wwcc_paid"}' WHERE rule = '"wwcc_paid"';
UPDATE position_requirements SET rule = '{"family":"wwcc_volunteer"}' WHERE rule = '"wwcc_volunteer"';
UPDATE position_requirements SET rule = '{"family":["wwcc_volunteer","wwcc_paid"]}' WHERE rule IN ('{"any_of":["wwcc_volunteer","wwcc_paid"]}', '{"any_of":["wwcc_paid","wwcc_volunteer"]}');
