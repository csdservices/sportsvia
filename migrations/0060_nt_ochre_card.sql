-- NT Ochre Card: the card shows a notice number. Organisations check validity on Territory Services
-- (name + notice number or date of birth). Nobody may start on an application alone: the organisation
-- applies to SAFE NT for a short-term exemption.
UPDATE qualification_types SET
  evidence = 'A photo of the front of your Ochre Card showing your name, notice number and expiry date. If you''re starting before your card arrives under a SAFE NT short-term exemption your organisation applied for, attach your SAFE NT receipt.',
  note = 'SAFE NT (NT Police). Organisations check validity at service.nt.gov.au before the person starts. Starting on an application alone isn''t allowed: the organisation applies for a short-term exemption. Valid 2 years.'
WHERE id IN ('wwcc_paid_nt', 'wwcc_volunteer_nt');
