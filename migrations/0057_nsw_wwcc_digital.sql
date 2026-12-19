-- NSW issues no card: the Working with Children Check is digital (Service NSW app). Cleared for
-- "paid and unpaid work" (number ends in E) or "unpaid work only" (ends in V). Employers verify at
-- https://wwccemployer.ocg.nsw.gov.au/Login before the person starts.
UPDATE qualification_types SET
  evidence = 'A screenshot of your check in the Service NSW app (or the email from the Office of the Children''s Guardian) showing your name, check number, expiry and type of clearance. A check valid for paid and unpaid work (number ends in E) is needed for paid work. You may start on an application (APP) number once your organisation has verified it.',
  note = 'NSW Office of the Children''s Guardian. Digital only: no card is issued. Employers must verify it at wwccemployer.ocg.nsw.gov.au before the person starts. Valid 5 years.'
WHERE id = 'wwcc_paid_nsw';
UPDATE qualification_types SET
  evidence = 'A screenshot of your check in the Service NSW app (or the email from the Office of the Children''s Guardian) showing your name, check number, expiry and type of clearance. A check for unpaid work only (number ends in V) or for paid and unpaid work (ends in E) is accepted. You may start on an application (APP) number once your organisation has verified it.',
  note = 'NSW Office of the Children''s Guardian. Digital only: no card is issued. Employers must verify it at wwccemployer.ocg.nsw.gov.au before the person starts. Valid 5 years.'
WHERE id = 'wwcc_volunteer_nsw';
