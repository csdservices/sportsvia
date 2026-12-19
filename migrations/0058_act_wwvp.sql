-- ACT: Working with Vulnerable People (WWVP) registration. The registration number (digits, under
-- "Registration No." on the card) is required; organisations confirm it with Access Canberra (wwvp@act.gov.au).
UPDATE qualification_types SET
  evidence = 'A photo of the front of your ACT WWVP card showing your name, registration number (under "Registration No.") and registration expiry.',
  note = 'Access Canberra. Organisations must confirm the registration is current by emailing wwvp@act.gov.au, check its type, conditions and restrictions allow the role, and email their staff list. Valid 5 years.'
WHERE id IN ('wwcc_paid_act', 'wwcc_volunteer_act');
