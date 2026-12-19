-- Tasmania RWVP: card shows Registration No., Expires, D.O.B. and the class (EMPLOYEE/VOLUNTEER or VOLUNTEERING).
-- Employers must check registration with the checking tool or Employer Portal before the person starts:
-- the card itself isn't proof.
UPDATE qualification_types SET
  evidence = 'A photo of the front of your Working with Vulnerable People card showing your name, Registration No., expiry and the class along the bottom (EMPLOYEE/VOLUNTEER or VOLUNTEERING).',
  note = 'Tasmanian Department of Justice. Employers check registration with the RWVP checking tool or Employer Portal before the person starts (the card isn''t proof), add themselves within 10 working days and remove themselves within 10 working days of the person leaving. Valid 5 years.'
WHERE id IN ('wwcc_paid_tas', 'wwcc_volunteer_tas');
