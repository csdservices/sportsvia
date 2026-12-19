-- ACT WWVP registrations are General, Role-based (restricted to stated activities with a stated employer)
-- or Conditional. Organisations must check the type and any conditions allow the role.
ALTER TABLE qualification_records ADD COLUMN registration_type TEXT;   -- general | role_based | conditional
ALTER TABLE qualification_records ADD COLUMN registration_conditions TEXT;
