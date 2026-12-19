-- Suspension and cancellation notices for any state's Working with Children Check, not just Queensland Blue Cards.
-- NULL state = Queensland (every notice recorded before this).
ALTER TABLE bluecard_notices ADD COLUMN state TEXT;
CREATE INDEX idx_bc_notices_state ON bluecard_notices(org_id, person_id, state, cleared_at);
